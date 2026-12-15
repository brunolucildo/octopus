import { z } from "zod";

/** Mesmo limite da API (spec 0003). A API continua sendo a fonte de verdade. */
export const RUN_INPUT_MAX_LENGTH = 10_000;

/** Resumo do run (lista de runs): sem os passos. */
export const runSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  origin: z.string(),
  /** Run do agente de origem que disparou este (origem "agent"). */
  triggeredByRunId: z.string().nullable(),
  status: z.enum(["completed", "failed", "awaiting_approval"]),
  input: z.string(),
  output: z.string().nullable(),
  error: z.string().nullable(),
  durationMs: z.number(),
  model: z.string(),
  temperature: z.number(),
  startedAt: z.string(),
  /** Objetivo do run (spec 0008): hoje igual à entrada. */
  goal: z.string(),
  /** Passos gravados; `0` em runs anteriores à spec 0008 e em encadeamentos ignorados. */
  iterations: z.number().int().min(0),
  /** String de propósito: valor que o app não conhece aparece cru em vez de derrubar a lista. `null` enquanto aguarda aprovação. */
  stopReason: z.string().nullable(),
  /** O agente exigia aprovação quando o run começou (spec 0013); API antiga não manda o campo. */
  requiresApproval: z.boolean().default(false),
});

export const runToolCallSchema = z.object({
  id: z.string(),
  toolId: z.string(),
  /** Entrada pedida pelo modelo, já serializada e redigida pela API. */
  input: z.string(),
});

export const runObservationSchema = z.object({
  toolCallId: z.string(),
  toolId: z.string(),
  ok: z.boolean(),
  /** Resultado ou mensagem de erro da tool, já serializado, redigido e cortado pela API. */
  content: z.string(),
});

export const runTransitionSchema = z.object({
  from: z.string(),
  to: z.string(),
  at: z.string(),
});

/** Revisão do passo (spec 0013): `null` quando o agente não exigia aprovação. */
export const runApprovalSchema = z.object({
  status: z.enum(["pending", "approved", "rejected", "expired", "interrupted"]),
  requestedAt: z.string(),
  decidedAt: z.string().nullable(),
  reason: z.string().nullable(),
});

export const runStepSchema = z.object({
  iteration: z.number().int(),
  decision: z.string(),
  // Passo decidido pelo cache ou pelo provedor (spec 0012); a API antiga não manda o campo.
  decisionSource: z.enum(["provider", "cache"]).default("provider"),
  thought: z.string().nullable(),
  toolCalls: z.array(runToolCallSchema),
  observations: z.array(runObservationSchema),
  approval: runApprovalSchema.nullable().default(null),
  transitions: z.array(runTransitionSchema),
  startedAt: z.string(),
  durationMs: z.number(),
});

/** Run com os passos (`POST` e `GET /agents/:id/runs/:runId`). */
export const runDetailSchema = runSchema.extend({ steps: z.array(runStepSchema) });

export type Run = z.infer<typeof runSchema>;
export type RunDetail = z.infer<typeof runDetailSchema>;
export type RunStep = z.infer<typeof runStepSchema>;
export type RunApproval = z.infer<typeof runApprovalSchema>;
export type RunToolCall = z.infer<typeof runToolCallSchema>;
export type RunObservation = z.infer<typeof runObservationSchema>;
export type RunStatus = Run["status"];

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  completed: "Concluído",
  failed: "Falhou",
  awaiting_approval: "Aguardando aprovação",
};

export const RUN_ORIGIN_LABEL: Record<string, string> = {
  manual: "manual",
  agent: "Disparado por agente",
};

export const STOP_REASON_LABEL: Record<string, string> = {
  goal_achieved: "Objetivo alcançado",
  max_iterations: "Limite de iterações",
  timeout: "Tempo esgotado",
  error: "Erro",
  rejected: "Rejeitado",
  approval_expired: "Aprovação expirada",
  interrupted: "Interrompido",
};

export const APPROVAL_STATUS_LABEL: Record<RunApproval["status"], string> = {
  pending: "Aguardando aprovação",
  approved: "Aprovado",
  rejected: "Rejeitado",
  expired: "Expirado",
  interrupted: "Interrompido",
};

/** Mesmo limite da API para o motivo da rejeição. */
export const APPROVAL_REASON_MAX_LENGTH = 500;

export const STEP_DECISION_LABEL: Record<string, string> = {
  final_answer: "Resposta final",
  tool_calls: "Chamou tools",
  error: "Erro",
};

/** Só o cache recebe etiqueta: decisão do provedor é o comportamento esperado e fica sem selo. */
export const DECISION_SOURCE_LABEL: Record<RunStep["decisionSource"], string | null> = {
  provider: null,
  cache: "Decisão do cache",
};

export const LOOP_STATE_LABEL: Record<string, string> = {
  idle: "Ocioso",
  perceiving: "Perceber",
  reasoning: "Raciocinar",
  acting: "Agir",
  observing: "Observar",
  awaiting_approval: "Aguardando aprovação",
  completed: "Concluído",
  failed: "Falhou",
};

/** Rótulo em pt-BR; valor que o app não conhece (API mais nova) aparece como veio. */
export function labelOf(labels: Record<string, string>, value: string): string {
  return Object.hasOwn(labels, value) ? (labels[value] ?? value) : value;
}

/** Motivo de parada em texto; "—" enquanto o run aguarda aprovação (ainda não parou). */
export function stopReasonLabel(stopReason: string | null): string {
  return stopReason === null ? "—" : labelOf(STOP_REASON_LABEL, stopReason);
}

/** "Sem iterações", "1 iteração", "5 iterações". */
export function iterationsLabel(count: number): string {
  if (count === 0) return "Sem iterações";
  return count === 1 ? "1 iteração" : `${count} iterações`;
}

/**
 * Sequência de estados de um passo ("Ocioso → Perceber → Raciocinar → Concluído"): cada
 * transição acrescenta seu destino; a origem só entra quando não continua a anterior.
 */
export function transitionPath(transitions: ReadonlyArray<{ from: string; to: string }>): string[] {
  const path: string[] = [];
  for (const transition of transitions) {
    if (path.at(-1) !== transition.from) path.push(transition.from);
    path.push(transition.to);
  }
  return path.map((state) => labelOf(LOOP_STATE_LABEL, state));
}
