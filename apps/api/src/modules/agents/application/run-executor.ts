import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Agent } from '../domain/agent.js';
import { interruptPendingRun } from '../domain/approval.js';
import { RunNotAwaitingApprovalError } from '../domain/errors.js';
import { MAX_MEMORIES_PER_AGENT, selectMemoriesToInject, type Memory } from '../domain/memory.js';
import type { RunOutcome, TransitionEvent } from '../domain/run-trace.js';
import { RUN_CHAIN_MAX_DEPTH, RUN_INPUT_MAX_LENGTH, type Run } from '../domain/run.js';
import { AgentLoop } from './agent-loop.js';
import { PendingApprovals, type PendingRun, type RunContext } from './pending-approvals.js';
import type { AgentTool } from './ports/agent-tool.js';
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
import { RunSession, type SessionSegment } from './run-session.js';

/** De onde vem o run: manual (sem origem) ou encadeado a partir do run de outro agente. */
export type RunOriginInfo = { origin: 'manual'; triggeredByRunId: null } | { origin: 'agent'; triggeredByRunId: string };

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
  ) {}

  /** Espera os encadeamentos em andamento terminarem (testes e encerramento ordenado). */
  async waitForChains(): Promise<void> {
    while (this.pendingChains.size > 0) {
      await Promise.allSettled(this.pendingChains);
    }
  }

  /**
   * Roda o loop até o desfecho ou até a pausa e grava o run. O objetivo do run é a própria entrada (spec 0008, P2).
   * Falha de execução também é um run: grava e devolve, com os passos até onde foram.
   */
  async start(agent: Agent, input: string, origin: RunOriginInfo, depth: number): Promise<Run> {
    const runId = randomUUID();
    const startedAt = new Date();
    // Retrato da memória hard, lido antes do loop e do tempo limite: falha de leitura é falha de repositório (500).
    const memories = await this.loadMemories(runId, agent);
    const session = new RunSession({
      loop: this.loop,
      agent,
      goal: input,
      runId,
      memories,
      tools: this.toolsFor(agent),
      requiresApproval: agent.requiresApproval,
      onTransition: (event, activeMs) => this.logTransition(runId, agent.id, event, activeMs),
    });
    const context: RunContext = { runId, agent, input, ...origin, startedAt, depth, session };
    return this.settle(context, await session.start(), 'create');
  }

  /** Entrega a decisão a um run já tirado do registro (`PendingApprovals.take`) e grava o resultado. */
  async resume(pending: PendingRun, decision: ApprovalDecision): Promise<Run> {
    try {
      return await this.settle(pending, await pending.session.resume(decision), 'update');
    } finally {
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
      this.scheduleChain(context.agent, saved, context.depth);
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
  private scheduleChain(agent: Agent, run: Run, depth: number): void {
    if (run.status !== 'completed' || agent.trigger?.type !== 'agent') return;

    const task: Promise<void> = this.dispatchChain(agent.trigger.config.agentId, run, depth)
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

  private async dispatchChain(targetId: string, sourceRun: Run, depth: number): Promise<void> {
    const target = await this.agentsRepository.findById(targetId);
    if (!target) {
      this.logger.warn(`Encadeamento ignorado: destino removido. agenteOrigem=${sourceRun.agentId} run=${sourceRun.id}`);
      return;
    }

    const output = sourceRun.output ?? '';
    const input = output.slice(0, RUN_INPUT_MAX_LENGTH);
    const origin: RunOriginInfo = { origin: 'agent', triggeredByRunId: sourceRun.id };

    const skipReason =
      target.status !== 'active'
        ? 'agente de destino inativo.'
        : depth >= RUN_CHAIN_MAX_DEPTH
          ? `limite de ${RUN_CHAIN_MAX_DEPTH} encadeamentos atingido.`
          : output.trim() === ''
            ? 'o agente de origem não produziu saída.'
            : null;

    if (skipReason !== null) {
      await this.recordSkipped(target, input, origin, `Encadeamento ignorado: ${skipReason}`);
      return;
    }

    await this.start(target, input, origin, depth + 1);
  }

  /** Deixa no histórico do destino o motivo de o encadeamento não ter rodado. */
  private async recordSkipped(target: Agent, input: string, origin: RunOriginInfo, error: string): Promise<void> {
    await this.runsRepository.create({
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
      stopReason: 'error',
      requiresApproval: target.requiresApproval,
      steps: [],
    });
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
