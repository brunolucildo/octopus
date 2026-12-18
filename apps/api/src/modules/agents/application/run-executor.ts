import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Agent } from '../domain/agent.js';
import { interruptPendingRun } from '../domain/approval.js';
import { RunNotAwaitingApprovalError } from '../domain/errors.js';
import { MAX_MEMORIES_PER_AGENT, selectMemoriesToInject, type Memory } from '../domain/memory.js';
import { GuardrailBlockedError, RunLimitExceededError } from '../domain/errors.js';
import { inputBlockedMessage } from '../domain/guardrails/messages.js';
import { redactSecrets } from '../domain/run-failure.js';
import { RUN_LIMITS, type RunLimits } from '../domain/run-limits.js';
import type { RunOutcome, TransitionEvent } from '../domain/run-trace.js';
import { reasoningOf, type RunTelemetryEvent } from '../domain/visualization.js';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
import {
  EMPTY_USAGE,
  RUN_CHAIN_MAX_DEPTH,
  RUN_INPUT_MAX_LENGTH,
  totalTokens,
  type Run,
  type StopReason,
} from '../domain/run.js';
import { AgentLoop } from './agent-loop.js';
import { GuardrailService } from './guardrail-service.js';
import { EMPTY_CHAIN, PendingApprovals, type ChainTotals, type PendingRun, type RunContext } from './pending-approvals.js';
import type { AgentTool } from './ports/agent-tool.js';
import type { ReasoningModel } from './ports/reasoning-model.js';
import { AGENTS_REPOSITORY } from './ports/agents.repository.js';
import type { AgentsRepository } from './ports/agents.repository.js';
import type { ApprovalDecision } from './ports/approval-gate.js';
import { MEMORIES_REPOSITORY } from './ports/memories.repository.js';
import type { MemoriesRepository } from './ports/memories.repository.js';
import { RUNS_REPOSITORY } from './ports/runs.repository.js';
import type { RunsRepository } from './ports/runs.repository.js';
import { TOOL_ACCESS_POLICY } from './ports/tool-access-policy.js';
import type { ToolAccessPolicy } from './ports/tool-access-policy.js';
import { TOOL_REGISTRY } from './ports/tool-registry.js';
import type { ToolRegistry } from './ports/tool-registry.js';
import { NO_RUN_TELEMETRY, RUN_TELEMETRY, type RunTelemetry } from './ports/run-telemetry.js';
import { RunLimiter, type RunKind, type RunSlot } from './run-limiter.js';
import { RunSession, type SessionSegment } from './run-session.js';

/** Entrada gravada no run encadeado barrado por guardrail quando o texto não pode aparecer (spec 0014, R27). */
const BLOCKED_INPUT_PLACEHOLDER = '[entrada bloqueada por guardrail]';

/** De onde vem o run: manual, encadeado a partir do run de outro agente ou disparado por evento do GitHub. */
export type RunOriginInfo =
  | { origin: 'manual'; triggeredByRunId: null }
  | { origin: 'agent'; triggeredByRunId: string }
  | { origin: 'github'; triggeredByRunId: null };

/**
 * Ajustes do run vindos de quem o inicia (só o chat usa; spec 0019): a vaga já reservada antes do roteamento,
 * que o executor assume e libera sem um segundo `acquire`, e o modelo deste run no lugar do padrão.
 */
export type StartOptions = { slot?: RunSlot; model?: ReasoningModel };

type ApprovalLogEvent = 'requested' | 'approved' | 'rejected' | 'expired' | 'interrupted';

/**
 * Executa e grava runs: do início até o desfecho ou até a pausa na aprovação, e retoma o run pausado quando o
 * operador decide. É o único ponto que escreve o run no repositório e agenda o encadeamento (spec 0007/0013).
 */
@Injectable()
export class RunExecutor {
  private readonly logger = new Logger(RunExecutor.name);
  /** Encadeamentos em andamento (em memória: se o servidor reiniciar, a cadeia em curso se perde). */
  private readonly pendingChains = new Set<Promise<void>>();

  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    @Inject(RUNS_REPOSITORY)
    private readonly runsRepository: RunsRepository,
    private readonly loop: AgentLoop,
    @Inject(TOOL_REGISTRY)
    private readonly toolRegistry: ToolRegistry,
    @Inject(TOOL_ACCESS_POLICY)
    private readonly toolAccessPolicy: ToolAccessPolicy,
    @Inject(MEMORIES_REPOSITORY)
    private readonly memoriesRepository: MemoriesRepository,
    private readonly pendingApprovals: PendingApprovals,
    private readonly guardrails: GuardrailService,
    private readonly limiter: RunLimiter,
    @Inject(RUN_LIMITS)
    private readonly limits: RunLimits,
    // Telemetria da visualização (spec 0018); sem ela (testes), nada é publicado.
    @Optional()
    @Inject(RUN_TELEMETRY)
    private readonly telemetry: RunTelemetry = NO_RUN_TELEMETRY,
  ) {}

  /** Espera os encadeamentos em andamento terminarem (testes e encerramento ordenado). */
  async waitForChains(): Promise<void> {
    while (this.pendingChains.size > 0) {
      await Promise.allSettled(this.pendingChains);
    }
  }

  /**
   * Inicia o run sem esperar o desfecho e o registra junto com os encadeamentos (`waitForChains`). Quem chama
   * trata o resultado (sucesso, falha ou recusa de limite) pela promessa devolvida (spec 0015, R16).
   */
  startInBackground(agent: Agent, input: string, origin: RunOriginInfo, depth: number): Promise<Run> {
    const task = this.start(agent, input, origin, depth);
    const tracked: Promise<void> = task
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        this.pendingChains.delete(tracked);
      });
    this.pendingChains.add(tracked);
    return task;
  }

  /**
   * Roda o loop até o desfecho ou até a pausa e grava o run. O objetivo do run é a própria entrada (spec 0008, P2).
   * Falha de execução também é um run: grava e devolve, com os passos até onde foram.
   *
   * Antes de gastar: confere os limites do usuário (429, sem criar run) e os guardrails de entrada (run manual
   * barrado → `GuardrailBlockedError` sem run; encadeado → run `failed`/`guardrail_blocked`). A vaga de execução
   * é devolvida quando o run termina ou pausa na aprovação (spec 0014). Com `options.slot`, a vaga já foi
   * reservada por quem chama: o executor não pede outra e a devolve ao fim, como a sua (spec 0019, R14).
   */
  async start(
    agent: Agent,
    input: string,
    origin: RunOriginInfo,
    depth: number,
    userId: string | null = null,
    chain: ChainTotals = EMPTY_CHAIN,
    options: StartOptions = {},
  ): Promise<Run> {
    const kind: RunKind = origin.origin === 'manual' ? 'manual' : origin.origin === 'github' ? 'github' : 'chained';
    let slot = options.slot;
    try {
      if (slot === undefined) {
        if (kind === 'manual') this.assertApprovalCapacity(agent, userId);
        slot = this.limiter.acquire(userId, kind);
      }
      return await this.startWithinLimits(agent, input, origin, depth, userId, chain, options.model);
    } finally {
      slot?.release();
    }
  }

  private async startWithinLimits(
    agent: Agent,
    input: string,
    origin: RunOriginInfo,
    depth: number,
    userId: string | null,
    chain: ChainTotals,
    model: ReasoningModel | undefined,
  ): Promise<Run> {
    const runId = randomUUID();
    const startedAt = new Date();

    const gate = await this.guardrails.checkInput(agent, input, { runId, agentId: agent.id, userId });
    if (!gate.allowed) {
      if (origin.origin === 'manual') throw new GuardrailBlockedError(gate.rule);
      return this.recordBlockedInput(agent, input, origin, runId, startedAt, userId, gate);
    }

    // Retrato da memória hard, lido antes do loop e do tempo limite: falha de leitura é falha de repositório (500).
    const memories = await this.loadMemories(runId, agent);
    this.publishStarted(agent.id, runId, origin.origin, false);
    const session: RunSession = new RunSession({
      loop: this.loop,
      agent,
      goal: input,
      runId,
      memories,
      tools: this.toolsFor(agent),
      requiresApproval: agent.requiresApproval,
      userId,
      initialEvents: gate.events,
      initialUsage: gate.usage,
      timeoutMs: this.limits.timeoutMs,
      depth,
      ...(model !== undefined ? { model } : {}),
      onTransition: (event, activeMs) => {
        this.logTransition(runId, agent.id, event, activeMs);
        if (event.from === 'reasoning') this.publishStep(agent.id, runId, session);
      },
    });
    const context: RunContext = { runId, agent, input, ...origin, userId, startedAt, depth, chain, session };
    return this.settle(context, await session.start(), 'create');
  }

  /** Aprovações pendentes são loops vivos em memória: há teto por usuário e no total (spec 0014, R20). */
  private assertApprovalCapacity(agent: Agent, userId: string | null): void {
    if (!agent.requiresApproval) return;
    const perUser = userId === null ? 0 : this.pendingApprovals.countForUser(userId);
    if (perUser >= this.limits.pendingPerUser || this.pendingApprovals.size >= this.limits.pendingTotal) {
      throw new RunLimitExceededError('Há runs demais aguardando aprovação.', 60);
    }
  }

  /** Run encadeado cuja entrada um guardrail barrou: fica no histórico, sem chamar o modelo e sem repetir o conteúdo. */
  private async recordBlockedInput(
    agent: Agent,
    input: string,
    origin: RunOriginInfo,
    runId: string,
    startedAt: Date,
    userId: string | null,
    gate: Extract<Awaited<ReturnType<GuardrailService['checkInput']>>, { allowed: false }>,
  ): Promise<Run> {
    // Segredo é gravado já redigido; nos demais casos o texto não é guardado.
    const stored = gate.rule === 'secret_in_input' ? redactSecrets(input) : BLOCKED_INPUT_PLACEHOLDER;
    return this.createAndPublish({
      id: runId,
      agentId: agent.id,
      ...origin,
      status: 'failed',
      input: stored,
      output: null,
      error: inputBlockedMessage(gate.rule),
      durationMs: 0,
      model: agent.model,
      temperature: agent.temperature,
      startedAt,
      goal: stored,
      iterations: 0,
      stopReason: 'guardrail_blocked',
      requiresApproval: agent.requiresApproval,
      usageTotal: gate.usage,
      guardrailEvents: gate.events,
      startedByUserId: userId,
      steps: [],
    });
  }

  /** Entrega a decisão a um run já tirado do registro (`PendingApprovals.take`) e grava o resultado. */
  async resume(pending: PendingRun, decision: ApprovalDecision): Promise<Run> {
    // Retomar reocupa a vaga de execução sem recusar: o run já foi aceito e aprovado.
    const slot = this.limiter.acquireForResume(pending.userId);
    if (decision.type === 'approved') this.publishStarted(pending.agent.id, pending.runId, pending.origin, true);
    try {
      return await this.settle(pending, await pending.session.resume(decision), 'update');
    } finally {
      slot.release();
      this.pendingApprovals.release(pending.runId);
    }
  }

  /** O prazo de 24 h acabou sem decisão. */
  async expire(runId: string): Promise<void> {
    const pending = this.pendingApprovals.take(runId);
    if (pending === null) return;
    this.logApproval('expired', pending.runId, pending.agent.id, pending.proposal.iteration, pending.proposal.toolCalls);
    try {
      await this.resume(pending, { type: 'denied', denial: 'expired', reason: null });
    } catch (error) {
      this.logger.error(`Falha ao expirar a aprovação: run=${runId} erro=${error instanceof Error ? error.name : 'desconhecido'}`);
    }
  }

  /**
   * Run `awaiting_approval` sem loop vivo (servidor reiniciado): marca `failed`/`interrupted`.
   * Devolve `true` se marcou; nunca lança (a falha vai para o log, sem conteúdo do run).
   */
  async interruptOrphan(agentId: string, runId: string): Promise<boolean> {
    try {
      const run = await this.runsRepository.findById(agentId, runId);
      if (run?.status !== 'awaiting_approval') return false;
      const saved = await this.runsRepository.update(interruptPendingRun(run, new Date()));
      if (saved === null) return false;
      this.publishFinished(saved);
      const step = run.steps.at(-1);
      const proposed = (step?.toolCalls ?? []).filter(
        (call) => !step?.observations.some((observation) => observation.toolCallId === call.id),
      );
      this.logApproval('interrupted', run.id, run.agentId, run.iterations, proposed);
      return true;
    } catch (error) {
      this.logger.error(
        `Falha ao marcar o run como interrompido: run=${runId} erro=${error instanceof Error ? error.name : 'desconhecido'}`,
      );
      return false;
    }
  }

  logApproval(
    event: ApprovalLogEvent,
    runId: string,
    agentId: string,
    iteration: number,
    toolCalls: ReadonlyArray<{ toolId: string }>,
  ): void {
    // Só ids e contagem: nunca o objetivo, a entrada das tools, o motivo da rejeição nem segredo.
    this.logger.log({
      event: `agent.run.approval.${event}`,
      runId,
      agentId,
      iteration,
      toolIds: toolCalls.map((call) => call.toolId),
      count: toolCalls.length,
    });
  }

  /** Grava o trecho e, se terminou como `completed`, agenda o encadeamento; se pausou, registra a pendência. */
  private async settle(context: RunContext, segment: SessionSegment, mode: 'create' | 'update'): Promise<Run> {
    const persist = (run: Run) => (mode === 'create' ? this.runsRepository.create(run) : this.runsRepository.update(run));

    if (segment.kind === 'finished') {
      const saved = await persist(this.buildRun(context, segment.outcome));
      if (saved === null) throw new RunNotAwaitingApprovalError();
      this.publishFinished(saved);
      this.scheduleChain(context.agent, saved, context.depth, context.userId, {
        tokens: context.chain.tokens + totalTokens(saved.usageTotal),
        activeMs: context.chain.activeMs + saved.durationMs,
      });
      return saved;
    }

    // Pausa: grava o run pendente antes de aceitar decisões. Se a gravação falha, nada executa e o loop é descartado.
    let saved: Run | null;
    try {
      saved = await persist(this.buildRun(context, null));
    } catch (error) {
      context.session.discard();
      throw error;
    }
    if (saved === null) {
      context.session.discard();
      throw new RunNotAwaitingApprovalError();
    }

    this.publish({
      agentId: saved.agentId,
      type: 'run.awaiting_approval',
      runId: saved.id,
      payload: {
        iteration: segment.proposal.iteration,
        toolIds: segment.proposal.toolCalls.map((call) => call.toolId),
      },
    });
    const requestedAt = context.session.trace.steps.at(-1)?.approval?.requestedAt ?? new Date();
    this.pendingApprovals.register({ ...context, proposal: segment.proposal, requestedAt }, (runId) => {
      void this.expire(runId);
    });
    this.logApproval(
      'requested',
      context.runId,
      context.agent.id,
      segment.proposal.iteration,
      segment.proposal.toolCalls,
    );
    return saved;
  }

  private buildRun(context: RunContext, outcome: RunOutcome | null): Run {
    const { session, agent } = context;
    return {
      id: context.runId,
      agentId: agent.id,
      origin: context.origin,
      triggeredByRunId: context.triggeredByRunId,
      status: outcome === null ? 'awaiting_approval' : outcome.status,
      input: context.input,
      output: outcome?.status === 'completed' ? outcome.output : null,
      error: outcome?.status === 'failed' ? outcome.error : null,
      // Só o tempo ativo: a espera pela aprovação não entra.
      durationMs: Math.max(0, Math.round(session.budget.consumedMs)),
      model: agent.model,
      temperature: agent.temperature,
      startedAt: context.startedAt,
      goal: session.trace.goal,
      iterations: session.trace.iterations,
      stopReason: outcome?.stopReason ?? null,
      requiresApproval: agent.requiresApproval,
      usageTotal: session.trace.usageTotal,
      guardrailEvents: [...session.trace.guardrailEvents],
      startedByUserId: context.userId,
      // Retrato dos passos: o loop pausado continua mexendo no passo atual depois da gravação.
      steps: structuredClone([...session.trace.steps]),
    };
  }

  /** Memórias do agente que entram no contexto deste run (as mais recentes que cabem nos limites). */
  private async loadMemories(runId: string, agent: Agent): Promise<Memory[]> {
    const stored = await this.memoriesRepository.findByAgent(agent.id, MAX_MEMORIES_PER_AGENT);
    const { memories, chars } = selectMemoriesToInject(stored);
    if (memories.length > 0) {
      // Só contagens: nunca a chave nem o conteúdo das memórias.
      this.logger.log({ event: 'agent.memory.injected', runId, agentId: agent.id, count: memories.length, chars });
    }
    return memories;
  }

  /** Log estruturado da transição: ids, estados e duração ativa, nunca o conteúdo do run. */
  private logTransition(runId: string, agentId: string, event: TransitionEvent, durationMs: number): void {
    this.logger.log({
      event: 'agent.run.transition',
      runId,
      agentId,
      iteration: event.iteration,
      from: event.from,
      to: event.to,
      durationMs: Math.round(durationMs),
      ...(event.stopReason !== null ? { stopReason: event.stopReason } : {}),
    });
  }

  /** Só run `completed` de agente com trigger `agent` encadeia. `depth` é o nível do run (o manual é 0). */
  private scheduleChain(agent: Agent, run: Run, depth: number, userId: string | null, chain: ChainTotals): void {
    if (run.status !== 'completed' || agent.trigger?.type !== 'agent') return;

    const task: Promise<void> = this.dispatchChain(agent.trigger.config.agentId, run, depth, userId, chain)
      .catch((error: unknown) => {
        // Nunca derruba a requisição nem o processo; sem conteúdo de entrada ou saída no log.
        this.logger.error(
          `Falha ao encadear: agente=${agent.id} run=${run.id} erro=${error instanceof Error ? error.name : 'desconhecido'}`,
        );
      })
      .finally(() => {
        this.pendingChains.delete(task);
      });
    this.pendingChains.add(task);
  }

  private async dispatchChain(
    targetId: string,
    sourceRun: Run,
    depth: number,
    userId: string | null,
    chain: ChainTotals,
  ): Promise<void> {
    const target = await this.agentsRepository.findById(targetId);
    if (!target) {
      this.logger.warn(`Encadeamento ignorado: destino removido. agenteOrigem=${sourceRun.agentId} run=${sourceRun.id}`);
      return;
    }

    const output = sourceRun.output ?? '';
    const input = output.slice(0, RUN_INPUT_MAX_LENGTH);
    const origin: RunOriginInfo = { origin: 'agent', triggeredByRunId: sourceRun.id };

    const skip: { reason: string; stopReason: StopReason } | null =
      target.status !== 'active'
        ? { reason: 'agente de destino inativo.', stopReason: 'error' }
        : depth >= RUN_CHAIN_MAX_DEPTH
          ? { reason: `limite de ${RUN_CHAIN_MAX_DEPTH} encadeamentos atingido.`, stopReason: 'error' }
          : output.trim() === ''
            ? { reason: 'o agente de origem não produziu saída.', stopReason: 'error' }
            : chain.tokens > this.limits.chainMaxTotalTokens
              ? { reason: 'orçamento da cadeia esgotado.', stopReason: 'budget_exceeded' }
              : chain.activeMs > this.limits.chainMaxActiveMs
                ? { reason: 'tempo da cadeia esgotado.', stopReason: 'timeout' }
                : null;

    if (skip !== null) {
      await this.recordSkipped(target, input, origin, `Encadeamento ignorado: ${skip.reason}`, skip.stopReason, userId);
      return;
    }

    await this.start(target, input, origin, depth + 1, userId, chain);
  }

  /** Deixa no histórico do destino o motivo de o encadeamento não ter rodado. */
  private async recordSkipped(
    target: Agent,
    input: string,
    origin: RunOriginInfo,
    error: string,
    stopReason: StopReason,
    userId: string | null,
  ): Promise<void> {
    await this.createAndPublish({
      id: randomUUID(),
      agentId: target.id,
      ...origin,
      status: 'failed',
      input,
      output: null,
      error,
      durationMs: 0,
      model: target.model,
      temperature: target.temperature,
      startedAt: new Date(),
      goal: input,
      iterations: 0,
      stopReason,
      requiresApproval: target.requiresApproval,
      usageTotal: EMPTY_USAGE,
      guardrailEvents: [],
      startedByUserId: userId,
      steps: [],
    });
  }

  /** Grava um run que já nasce terminado (encadeado barrado ou ignorado) e avisa a visualização. */
  private async createAndPublish(run: Run): Promise<Run> {
    const saved = await this.runsRepository.create(run);
    this.publishFinished(saved);
    return saved;
  }

  private publishStarted(agentId: string, runId: string, origin: Run['origin'], resumed: boolean): void {
    this.publish({ agentId, type: 'run.started', runId, payload: { origin, resumed } });
  }

  /** Passo que acabou de decidir: só a decisão, os ids das tools e o texto do passo (já redigido e cortado). */
  private publishStep(agentId: string, runId: string, session: RunSession): void {
    const step = session.trace.steps.at(-1);
    if (step === undefined) return;
    this.publish({
      agentId,
      type: 'run.step',
      runId,
      payload: {
        iteration: step.iteration,
        decision: step.decision,
        reasoning: reasoningOf(step),
        toolIds: step.toolCalls.map((call) => call.toolId),
      },
    });
  }

  /** Desfecho gravado: só duração, passos e motivo; nunca a saída nem a mensagem de erro. */
  private publishFinished(run: Run): void {
    if (run.status === 'awaiting_approval') return;
    this.publish({
      agentId: run.agentId,
      type: run.status === 'completed' ? 'run.completed' : 'run.failed',
      runId: run.id,
      payload: { durationMs: run.durationMs, iterations: run.iterations, stopReason: run.stopReason },
    });
  }

  private publish(event: DistributiveOmit<RunTelemetryEvent, 'occurredAt'>): void {
    try {
      this.telemetry.publish({ ...event, occurredAt: new Date().toISOString() } as RunTelemetryEvent);
    } catch {
      // A telemetria é observacional: nunca muda o desfecho do run.
    }
  }

  /**
   * Lista todas as tools do catálogo e fica só com as que o agente pode usar.
   * Single-shot é uma única chamada ao modelo: não expõe tools, mesmo que o agente tenha tools liberadas.
   */
  private toolsFor(agent: Pick<Agent, 'allowedTools' | 'executionMode'>): AgentTool[] {
    if (agent.executionMode === 'single_shot') return [];
    return this.toolRegistry.list().filter((tool) => this.toolAccessPolicy.canUse(agent, tool.id));
  }
}
