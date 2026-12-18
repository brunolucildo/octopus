import { z } from "zod";
import { triggerSchema } from "@/features/agents/types";

/** Estados de um agente na cena (spec 0018, R6). */
export const VISUALIZATION_STATES = [
  "inactive",
  "idle",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
] as const;
export const visualizationStateSchema = z.enum(VISUALIZATION_STATES);
export type VisualizationState = z.infer<typeof visualizationStateSchema>;

/** Rótulo em texto: a cor nunca é o único sinal do estado. */
export const VISUALIZATION_STATE_LABEL: Record<VisualizationState, string> = {
  inactive: "Inativo",
  idle: "Ocioso",
  running: "Executando",
  awaiting_approval: "Aguardando aprovação",
  completed: "Concluído",
  failed: "Falhou",
};

const lastRunSchema = z.object({
  runId: z.string(),
  status: z.enum(["completed", "failed", "awaiting_approval"]),
  startedAt: z.string(),
  durationMs: z.number(),
  stopReason: z.string().nullable(),
  origin: z.string(),
});
export type VisualizationLastRun = z.infer<typeof lastRunSchema>;

export const visualizationAgentSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  status: z.enum(["active", "inactive"]),
  model: z.string(),
  trigger: triggerSchema.nullable(),
  allowedTools: z.array(z.string()),
  state: visualizationStateSchema,
  liveRunId: z.string().nullable(),
  lastRun: lastRunSchema.nullable(),
  lastReasoning: z.string().nullable(),
});
export type VisualizationAgent = z.infer<typeof visualizationAgentSchema>;

export const visualizationStateResponseSchema = z.object({
  agents: z.array(visualizationAgentSchema),
});

const envelope = <T extends string, P extends z.ZodType>(type: T, payload: P) =>
  z.object({
    agentId: z.string(),
    type: z.literal(type),
    occurredAt: z.string(),
    runId: z.string(),
    payload,
  });

/** Envelope da telemetria (spec 0018, R9/R10). Evento que o app não conhece é ignorado. */
export const telemetryEventSchema = z.discriminatedUnion("type", [
  envelope("run.started", z.object({ origin: z.string(), resumed: z.boolean() })),
  envelope(
    "run.step",
    z.object({
      iteration: z.number(),
      decision: z.string(),
      reasoning: z.string(),
      toolIds: z.array(z.string()),
    }),
  ),
  envelope("run.awaiting_approval", z.object({ iteration: z.number(), toolIds: z.array(z.string()) })),
  envelope(
    "run.completed",
    z.object({ durationMs: z.number(), iterations: z.number(), stopReason: z.string().nullable() }),
  ),
  envelope(
    "run.failed",
    z.object({ durationMs: z.number(), iterations: z.number(), stopReason: z.string().nullable() }),
  ),
]);
export type TelemetryEvent = z.infer<typeof telemetryEventSchema>;

/** Situação do canal em tempo real, mostrada no indicador da cena (R16). */
export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "unauthorized";

export const CONNECTION_LABEL: Record<ConnectionStatus, string> = {
  connecting: "Conectando…",
  connected: "Ao vivo",
  reconnecting: "Desconectado, reconectando…",
  unauthorized: "Sessão encerrada",
};
