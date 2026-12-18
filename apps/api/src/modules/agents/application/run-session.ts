import type { Agent } from '../domain/agent.js';
import { ActiveTimeBudget } from '../domain/active-time-budget.js';
import { RunTimeoutError } from '../domain/errors.js';
import type { Memory } from '../domain/memory.js';
import { describeRunFailure } from '../domain/run-failure.js';
import { RunTrace, type RunOutcome, type TransitionEvent } from '../domain/run-trace.js';
import { RUN_TIMEOUT_MS, type GuardrailEvent, type TokenUsage } from '../domain/run.js';
import { AgentLoop } from './agent-loop.js';
import type { AgentTool } from './ports/agent-tool.js';
import type { ReasoningModel } from './ports/reasoning-model.js';
import type { ApprovalDecision, ApprovalGate, ApprovalProposal } from './ports/approval-gate.js';

/** Até onde a sessão chegou: pausou esperando o operador, ou terminou com um desfecho. */
export type SessionSegment =
  | { kind: 'paused'; proposal: ApprovalProposal }
  | { kind: 'finished'; outcome: RunOutcome };

export type RunSessionOptions = {
  loop: AgentLoop;
  agent: Pick<Agent, 'id' | 'name' | 'instructions' | 'model' | 'temperature' | 'executionMode' | 'guardrails'>;
  goal: string;
  runId: string;
  memories: readonly Memory[];
  tools: readonly AgentTool[];
  /** `true` para agente com aprovação; o loop então pausa antes de executar qualquer tool. */
  requiresApproval: boolean;
  /** Recebe cada transição com o tempo ativo (sem a espera pela aprovação) decorrido até ela. */
  onTransition?: (event: TransitionEvent, activeMs: number) => void;
  /** Usuário dono do run, para os logs dos guardrails. */
  userId?: string | null;
  /** Nível do run na cadeia (o manual é 0). */
  depth?: number;
  /** Eventos dos guardrails de entrada (marcações que não bloquearam) e tokens do juiz de entrada. */
  initialEvents?: readonly GuardrailEvent[];
  initialUsage?: TokenUsage;
  /** Modelo deste run no lugar do padrão do módulo (só o chat injeta; spec 0019). */
  model?: ReasoningModel;
  /** Relógio em ms (injetável nos testes). */
  now?: () => number;
  timeoutMs?: number;
};

/**
 * Uma execução do loop que pode parar na aprovação e continuar depois (spec 0013). O loop é uma única chamada
 * assíncrona que fica suspensa no portão; `start()` e `resume()` devolvem o trecho seguinte: pausa ou fim.
 *
 * O tempo limite conta só o tempo ativo: o relógio para na pausa e volta ao retomar.
 */
export class RunSession {
  readonly trace: RunTrace;
  readonly budget: ActiveTimeBudget;
  private readonly controller = new AbortController();
  private readonly timeoutMs: number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private segmentResolver: ((segment: SessionSegment) => void) | null = null;
  private decisionResolver: ((decision: ApprovalDecision) => void) | null = null;
  private started = false;

  constructor(private readonly options: RunSessionOptions) {
    const now = options.now ?? (() => performance.now());
    this.timeoutMs = options.timeoutMs ?? RUN_TIMEOUT_MS;
    this.budget = new ActiveTimeBudget(this.timeoutMs, now);
    this.trace = new RunTrace(options.goal, {
      now,
      onTransition: (event) => options.onTransition?.(event, this.budget.consumedMs),
    });
    for (const event of options.initialEvents ?? []) this.trace.recordGuardrailEvent(event);
    if (options.initialUsage) this.trace.addExtraUsage(options.initialUsage);
  }

  /** Há uma decisão pendente (o loop está parado no portão)? */
  get isPaused(): boolean {
    return this.decisionResolver !== null;
  }

  /** Começa o loop e devolve o primeiro trecho. */
  start(): Promise<SessionSegment> {
    if (this.started) throw new Error('A sessão já foi iniciada.');
    this.started = true;
    const segment = this.nextSegment();
    this.budget.start();
    this.armTimer();

    const gate: ApprovalGate = { request: (proposal) => this.pause(proposal) };
    const { loop, agent, runId, memories, tools, requiresApproval, userId, depth, model } = this.options;
    void loop
      .run({
        agent,
        trace: this.trace,
        runId,
        userId: userId ?? null,
        depth: depth ?? 0,
        memories,
        tools,
        signal: this.controller.signal,
        ...(requiresApproval ? { approvalGate: gate } : {}),
        ...(model !== undefined ? { model } : {}),
      })
      .catch((error: unknown) => {
        this.trace.fail('error', describeRunFailure(error));
      })
      .then(() => this.finish());
    return segment;
  }

  /** Entrega a decisão do operador e devolve o trecho seguinte. Só vale com a sessão pausada. */
  resume(decision: ApprovalDecision): Promise<SessionSegment> {
    const resolve = this.decisionResolver;
    if (resolve === null) throw new Error('A sessão não está aguardando decisão.');
    this.decisionResolver = null;
    const segment = this.nextSegment();
    if (decision.type === 'approved') {
      this.budget.start();
      this.armTimer();
    }
    resolve(decision);
    return segment;
  }

  /** Solta o loop pausado sem executar nada (agente removido, falha ao gravar a pausa). */
  discard(): void {
    const resolve = this.decisionResolver;
    if (resolve === null) return;
    this.decisionResolver = null;
    this.segmentResolver = null;
    resolve({ type: 'denied', denial: 'interrupted', reason: null });
  }

  private nextSegment(): Promise<SessionSegment> {
    return new Promise((resolve) => {
      this.segmentResolver = resolve;
    });
  }

  private pause(proposal: ApprovalProposal): Promise<ApprovalDecision> {
    this.budget.pause();
    this.clearTimer();
    return new Promise((resolve) => {
      this.decisionResolver = resolve;
      this.settle({ kind: 'paused', proposal });
    });
  }

  private finish(): void {
    this.clearTimer();
    this.budget.pause();
    // Sem desfecho só se o loop terminar sem decidir; nunca deixa o run sem registro.
    const outcome = this.trace.outcome ?? this.trace.fail('error', describeRunFailure(undefined));
    this.settle({ kind: 'finished', outcome });
  }

  private settle(segment: SessionSegment): void {
    const resolve = this.segmentResolver;
    this.segmentResolver = null;
    resolve?.(segment);
  }

  /**
   * Ao estourar o tempo ativo, o trace vai a `failed` antes do abort, então os passos já feitos ficam
   * registrados mesmo que o modelo ou a tool nunca retornem.
   */
  private armTimer(): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.trace.fail('timeout', new RunTimeoutError(this.timeoutMs).message);
      this.controller.abort();
      this.finish();
    }, Math.max(0, this.budget.remainingMs));
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
