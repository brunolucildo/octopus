export const RUN_ORIGINS = ['manual', 'agent', 'github'] as const;
export type RunOrigin = (typeof RUN_ORIGINS)[number];

/** `awaiting_approval` é o único status não terminal gravado: o run pausou à espera do operador (spec 0013). */
export const RUN_STATUSES = ['completed', 'failed', 'awaiting_approval'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/**
 * Por que o loop terminou. `completed` ⇔ `goal_achieved`; o run aguardando aprovação ainda não tem motivo (`null`).
 * `rejected`, `approval_expired` e `interrupted` vêm do modo de aprovação (spec 0013); `guardrail_blocked` e
 * `budget_exceeded` vêm da segurança de agentes (spec 0014).
 */
export const STOP_REASONS = [
  'goal_achieved',
  'max_iterations',
  'timeout',
  'error',
  'rejected',
  'approval_expired',
  'interrupted',
  'guardrail_blocked',
  'budget_exceeded',
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

/** O que o modelo decidiu em uma iteração (fase Raciocinar); `error` também marca o passo interrompido sem decisão. */
export const STEP_DECISIONS = ['final_answer', 'tool_calls', 'error'] as const;
export type StepDecision = (typeof STEP_DECISIONS)[number];

/** De onde veio a decisão do passo: chamada ao provedor neste run ou cache de duas camadas (spec 0012). */
export const DECISION_SOURCES = ['provider', 'cache'] as const;
export type DecisionSource = (typeof DECISION_SOURCES)[number];

/**
 * Limites do run (specs 0003 e 0008): entrada, tempo de execução, tamanho do histórico devolvido e loop.
 * `RUN_TIMEOUT_MS` é o valor padrão; o efetivo vem de `loadRunLimits` (variável `RUN_TIMEOUT_MS`, spec 0014).
 */
export const RUN_INPUT_MAX_LENGTH = 10_000;
export const RUN_TIMEOUT_MS = 60_000;
export const RUN_LIST_LIMIT = 50;
export const MAX_RUN_ITERATIONS = 5;
export const MAX_TOOL_CALLS_PER_ITERATION = 5;
export const STEP_TEXT_MAX_LENGTH = 2_000;

/** Encadeamento por trigger `agent` (spec 0007): o run original é o nível 0; o nível máximo é 5. */
export const RUN_CHAIN_MAX_DEPTH = 5;

/** Modo de aprovação (spec 0013): prazo para o operador decidir e tamanho máximo do motivo da rejeição. */
export const RUN_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
export const APPROVAL_REASON_MAX_LENGTH = 500;

/** Tokens gastos (ou estimados, quando o provedor não informa) por um passo ou pelo run inteiro (spec 0014, R16). */
export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  /** `true` quando algum valor é estimativa (o provedor não reportou o uso). */
  estimated: boolean;
};

export const EMPTY_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, estimated: false };

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    estimated: a.estimated || b.estimated,
  };
}

export function totalTokens(usage: TokenUsage): number {
  return usage.inputTokens + usage.outputTokens;
}

/** Guardrails (spec 0014): em que fase atuaram, qual regra e o que fizeram. Nunca carrega o conteúdo. */
export const GUARDRAIL_PHASES = ['input', 'output', 'observation'] as const;
export type GuardrailPhase = (typeof GUARDRAIL_PHASES)[number];

export const GUARDRAIL_ACTIONS = ['blocked', 'redacted', 'flagged'] as const;
export type GuardrailAction = (typeof GUARDRAIL_ACTIONS)[number];

export const GUARDRAIL_RULES = [
  'secret_in_input',
  'prompt_injection',
  'out_of_scope',
  'policy_violation',
  'judge_unavailable',
  'secret_in_output',
  'pii',
  'instructions_leak',
] as const;
export type GuardrailRule = (typeof GUARDRAIL_RULES)[number];

export type GuardrailEvent = {
  phase: GuardrailPhase;
  rule: GuardrailRule;
  action: GuardrailAction;
  /** `null` na fase de entrada (acontece antes da primeira iteração). */
  iteration: number | null;
};

/** Estado atual do loop; as transições válidas ficam em `agent-loop-state.ts`. */
export const LOOP_STATES = [
  'idle',
  'perceiving',
  'reasoning',
  'awaiting_approval',
  'acting',
  'observing',
  'completed',
  'failed',
] as const;
export type LoopState = (typeof LOOP_STATES)[number];

export type LoopTransition = {
  from: LoopState;
  to: LoopState;
  at: Date;
};

/** Tool pedida pelo modelo; `input` ainda não foi validado contra o schema da tool. */
export type ToolCallRequest = {
  id: string;
  toolId: string;
  input: unknown;
};

/** Tool pedida, como fica gravada no passo: entrada serializada, sem segredo e cortada. */
export type StepToolCall = {
  id: string;
  toolId: string;
  input: string;
};

export type StepObservation = {
  toolCallId: string;
  toolId: string;
  ok: boolean;
  /** Resultado (JSON) ou mensagem de erro, sem segredo e cortado; é o texto que o modelo recebe na iteração seguinte. */
  content: string;
};

export const STEP_APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'expired', 'interrupted'] as const;
export type StepApprovalStatus = (typeof STEP_APPROVAL_STATUSES)[number];

/** Decisão do operador sobre a proposta de tools do passo (spec 0013). */
export type StepApproval = {
  status: StepApprovalStatus;
  requestedAt: Date;
  /** `null` enquanto `pending`. */
  decidedAt: Date | null;
  /** Motivo informado ao rejeitar (já redigido e cortado). */
  reason: string | null;
  /** Usuário que aprovou ou rejeitou; `null` enquanto `pending` e nas decisões do sistema (expirou, interrompido). */
  decidedByUserId: string | null;
};

/** Registro de uma iteração do loop. */
export type RunStep = {
  iteration: number;
  decision: StepDecision;
  /** Passo sem decisão (interrompido) fica como `provider`. */
  decisionSource: DecisionSource;
  thought: string | null;
  toolCalls: StepToolCall[];
  observations: StepObservation[];
  /** `null` quando o passo não exigiu aprovação. */
  approval: StepApproval | null;
  /** Tokens da chamada ao modelo deste passo; zero quando a decisão veio do cache. */
  usage: TokenUsage;
  transitions: LoopTransition[];
  startedAt: Date;
  durationMs: number;
};

export type RunSummary = {
  id: string;
  agentId: string;
  origin: RunOrigin;
  /** Run do agente de origem que disparou este (origem `agent`); `null` nos demais. */
  triggeredByRunId: string | null;
  status: RunStatus;
  input: string;
  output: string | null;
  error: string | null;
  durationMs: number;
  /** Configuração do agente no momento do run (o agente pode mudar depois). */
  model: string;
  temperature: number;
  startedAt: Date;
  /** Objetivo do run: hoje igual à entrada (no agente cron, o prompt padrão). */
  goal: string;
  /** Número de passos gravados (run anterior ao loop: 0). */
  iterations: number;
  /** `null` só enquanto o run aguarda aprovação. */
  stopReason: StopReason | null;
  /** O agente exigia aprovação quando o run começou (snapshot; spec 0013). */
  requiresApproval: boolean;
  /** Soma dos tokens do run, incluindo as chamadas do juiz (spec 0014). */
  usageTotal: TokenUsage;
  /** O que os guardrails fizeram neste run, sem conteúdo. */
  guardrailEvents: GuardrailEvent[];
  /** Usuário que iniciou o run manual; o encadeado herda o da cadeia. `null` em run anterior à autenticação. */
  startedByUserId: string | null;
};

export type Run = RunSummary & {
  steps: RunStep[];
};

/** O id é gerado pelo servidor antes da gravação, para correlacionar logs e histórico. */
export type NewRun = Run;
