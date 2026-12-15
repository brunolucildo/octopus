import { isTerminalState, transition } from './agent-loop-state.js';
import { approvalFailure, normalizeApprovalReason, type ApprovalDenial } from './approval.js';
import { InvalidLoopTransitionError } from './errors.js';
import {
  EMPTY_USAGE,
  addUsage,
  type DecisionSource,
  type GuardrailEvent,
  type LoopState,
  type LoopTransition,
  type RunStep,
  type StepObservation,
  type StopReason,
  type TokenUsage,
  type ToolCallRequest,
} from './run.js';
import { sanitizeStepText, serializeForStep } from './step-text.js';

export type RunOutcome =
  | { status: 'completed'; output: string; stopReason: 'goal_achieved' }
  | { status: 'failed'; error: string; stopReason: Exclude<StopReason, 'goal_achieved'> };

/** Transição concluída, com o contexto necessário para o log (sem conteúdo do run). */
export type TransitionEvent = LoopTransition & {
  iteration: number;
  /** Só nas transições terminais. */
  stopReason: StopReason | null;
};

type RunTraceOptions = {
  /** Relógio em ms usado para medir os passos (padrão: `performance.now`). */
  now?: () => number;
  onTransition?: (event: TransitionEvent) => void;
};

/**
 * Estado do run durante o loop: objetivo (fixo), estado atual, passos e desfecho.
 * Só muda de estado por transições válidas e guarda os passos mesmo quando o run é interrompido.
 */
export class RunTrace {
  private currentState: LoopState = 'idle';
  private result: RunOutcome | null = null;
  private readonly recorded: RunStep[] = [];
  /** Tokens que não pertencem a um passo (chamadas do juiz). */
  private extraUsage: TokenUsage = EMPTY_USAGE;
  private readonly events: GuardrailEvent[] = [];
  private stepStartedAtMs = 0;
  /** Quando o relógio do passo parou (espera pela aprovação); `null` com o relógio correndo. */
  private clockPausedAtMs: number | null = null;
  private readonly now: () => number;
  private readonly onTransition: ((event: TransitionEvent) => void) | undefined;

  constructor(
    /** Objetivo do run; não muda depois de fixado. */
    readonly goal: string,
    options: RunTraceOptions = {},
  ) {
    this.now = options.now ?? (() => performance.now());
    this.onTransition = options.onTransition;
  }

  get state(): LoopState {
    return this.currentState;
  }

  get isTerminal(): boolean {
    return isTerminalState(this.currentState);
  }

  get outcome(): RunOutcome | null {
    return this.result;
  }

  get steps(): readonly RunStep[] {
    return this.recorded;
  }

  get iterations(): number {
    return this.recorded.length;
  }

  /** Soma dos tokens dos passos e das chamadas do juiz (spec 0014). */
  get usageTotal(): TokenUsage {
    return this.recorded.reduce((total, step) => addUsage(total, step.usage), this.extraUsage);
  }

  get guardrailEvents(): readonly GuardrailEvent[] {
    return this.events;
  }

  /** Raciocinar: tokens da chamada ao modelo deste passo (zero quando a decisão veio do cache). */
  recordUsage(usage: TokenUsage): void {
    this.currentStep().usage = usage;
  }

  /** Tokens gastos fora do loop (juiz de entrada e de saída); entram no orçamento do run. */
  addExtraUsage(usage: TokenUsage): void {
    this.extraUsage = addUsage(this.extraUsage, usage);
  }

  /** Guarda o que um guardrail fez, sem conteúdo. */
  recordGuardrailEvent(event: GuardrailEvent): void {
    this.events.push(event);
  }

  /** Perceber: abre a próxima iteração (`idle`/`observing` → `perceiving`). */
  startIteration(): void {
    transition(this.currentState, 'perceiving'); // recusa antes de abrir o passo
    this.closeCurrentStep();
    this.openStep();
    this.moveTo('perceiving');
  }

  /** Avança o estado por uma transição válida; lança `InvalidLoopTransitionError` caso contrário. */
  moveTo(next: LoopState): void {
    const step = this.currentStep();
    const from = this.currentState;
    this.currentState = transition(from, next);
    const entry: LoopTransition = { from, to: next, at: new Date() };
    step.transitions.push(entry);
    this.onTransition?.({ ...entry, iteration: step.iteration, stopReason: this.result?.stopReason ?? null });
  }

  /** Raciocinar → decisão de usar tools: guarda o texto do modelo e os pedidos (entrada serializada e redigida). */
  recordToolCalls(thought: string | null, requests: readonly ToolCallRequest[]): void {
    const step = this.currentStep();
    step.decision = 'tool_calls';
    step.thought = thought !== null && thought.trim() !== '' ? sanitizeStepText(thought) : null;
    step.toolCalls = requests.map((request) => ({
      id: request.id,
      toolId: request.toolId,
      input: serializeForStep(request.input),
    }));
  }

  /** Raciocinar: de onde veio a decisão (provedor ou cache); chamado logo depois de `reason()`. */
  recordDecisionSource(source: DecisionSource): void {
    this.currentStep().decisionSource = source;
  }

  /** Observar: guarda o resultado de uma tool no passo (o texto já vai sem segredo e cortado). */
  recordObservation(observation: StepObservation): void {
    this.currentStep().observations.push({ ...observation, content: sanitizeStepText(observation.content) });
  }

  /**
   * Raciocinar → aguardar aprovação (spec 0013): o passo guarda a decisão `pending` e o relógio dele para,
   * para que a espera não entre na duração do passo.
   */
  awaitApproval(): void {
    const step = this.currentStep();
    this.moveTo('awaiting_approval');
    step.approval = { status: 'pending', requestedAt: new Date(), decidedAt: null, reason: null, decidedByUserId: null };
    this.clockPausedAtMs = this.now();
  }

  /** Aprovação concedida: `awaiting_approval → acting`; o relógio do passo volta a correr. */
  approve(decidedByUserId: string | null = null): void {
    const step = this.currentStep();
    const approval = step.approval;
    if (approval === null || approval.status !== 'pending') {
      throw new InvalidLoopTransitionError(this.currentState, 'acting');
    }
    this.moveTo('acting');
    step.approval = { ...approval, status: 'approved', decidedAt: new Date(), decidedByUserId };
    this.resumeClock();
  }

  /** Rejeição, expiração ou interrupção: registra a decisão no passo e leva o run a `failed`. */
  deny(denial: ApprovalDenial, reason: string | null = null, decidedByUserId: string | null = null): RunOutcome {
    if (this.result) return this.result;
    const step = this.currentStep();
    const approval = step.approval;
    if (approval !== null && approval.status === 'pending') {
      step.approval = {
        ...approval,
        status: denial,
        decidedAt: new Date(),
        reason: denial === 'rejected' ? normalizeApprovalReason(reason) : null,
        decidedByUserId,
      };
    }
    this.resumeClock();
    const { stopReason, error } = approvalFailure(denial, reason);
    return this.fail(stopReason, error);
  }

  /** Reordena as observações do passo atual pela ordem dos pedidos do modelo (as recusadas entram antes da decisão). */
  orderObservations(toolCallIds: readonly string[]): void {
    const rank = (id: string) => {
      const index = toolCallIds.indexOf(id);
      return index === -1 ? toolCallIds.length : index;
    };
    this.currentStep().observations.sort((a, b) => rank(a.toolCallId) - rank(b.toolCallId));
  }

  /** Raciocinar → resposta final: objetivo alcançado. */
  complete(output: string): RunOutcome {
    if (this.result) return this.result;
    transition(this.currentState, 'completed'); // recusa antes de registrar o desfecho
    const step = this.currentStep();
    step.decision = 'final_answer';
    this.result = { status: 'completed', output, stopReason: 'goal_achieved' };
    this.moveTo('completed');
    this.closeCurrentStep();
    return this.result;
  }

  /** Leva o run a `failed` de qualquer estado ativo. Se já terminou, devolve o desfecho existente sem alterá-lo. */
  fail(stopReason: Exclude<StopReason, 'goal_achieved'>, error: string): RunOutcome {
    if (this.result) return this.result;
    this.result = { status: 'failed', error, stopReason };
    this.moveTo('failed');
    this.closeCurrentStep();
    return this.result;
  }

  /** Só falta passo se o run for interrompido antes da primeira iteração; nesse caso abre um para registrar a transição. */
  private currentStep(): RunStep {
    return this.recorded.at(-1) ?? this.openStep();
  }

  /** Um passo sem decisão (interrompido) fica como `error`. */
  private openStep(): RunStep {
    const step: RunStep = {
      iteration: this.recorded.length + 1,
      decision: 'error',
      decisionSource: 'provider',
      thought: null,
      toolCalls: [],
      observations: [],
      approval: null,
      usage: EMPTY_USAGE,
      transitions: [],
      startedAt: new Date(),
      durationMs: 0,
    };
    this.recorded.push(step);
    this.stepStartedAtMs = this.now();
    this.clockPausedAtMs = null;
    return step;
  }

  /** Desconta do passo o tempo em que o relógio ficou parado. */
  private resumeClock(): void {
    if (this.clockPausedAtMs === null) return;
    this.stepStartedAtMs += this.now() - this.clockPausedAtMs;
    this.clockPausedAtMs = null;
  }

  private closeCurrentStep(): void {
    const step = this.recorded.at(-1);
    if (step) step.durationMs = Math.max(0, Math.round(this.now() - this.stepStartedAtMs));
  }
}
