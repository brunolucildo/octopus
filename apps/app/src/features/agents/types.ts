import { z } from "zod";

export const DEFAULT_AGENT_MODEL = "gpt-4.1-mini";

/** Temperatura do modelo: de 0.1 a 2.0, em passos de 0.1, padrão 1.0 (mesma regra da API). */
export const MIN_AGENT_TEMPERATURE = 0.1;
export const MAX_AGENT_TEMPERATURE = 2;
export const AGENT_TEMPERATURE_STEP = 0.1;
export const DEFAULT_AGENT_TEMPERATURE = 1;

/** Modo de execução: uma chamada ao modelo sem tools (`single_shot`) ou o loop do agente (`loop`, padrão). */
export const EXECUTION_MODES = ["single_shot", "loop"] as const;
export const executionModeSchema = z.enum(EXECUTION_MODES);
export type ExecutionMode = z.infer<typeof executionModeSchema>;
export const DEFAULT_EXECUTION_MODE: ExecutionMode = "loop";

export const EXECUTION_MODE_LABEL: Record<ExecutionMode, string> = {
  single_shot: "Single-shot",
  loop: "Loop",
};

export const EXECUTION_MODE_HINT =
  "Single-shot faz uma única chamada ao modelo, sem tools: a resposta é a saída. Loop raciocina em até 5 iterações e usa as tools permitidas.";

/** Com `true`, nenhuma tool executa sem o operador aprovar a proposta do run (spec 0013). */
export const DEFAULT_REQUIRES_APPROVAL = false;

export const REQUIRES_APPROVAL_LABEL = "Exigir aprovação";

export const REQUIRES_APPROVAL_HINT =
  "O agente propõe as tools e o run para antes de executar qualquer uma. Nada roda até você aprovar no histórico de runs; rejeitar encerra o run sem executar nada.";

/**
 * Por que "Exigir aprovação" não tem efeito neste agente, ou `null` quando tem. O modo só pausa
 * quando o modelo pede tools (spec 0013): sem tools liberadas, ou em single-shot, o agente
 * responde direto e não há nada a aprovar.
 */
export function approvalNoEffectReason(agent: {
  executionMode: ExecutionMode;
  allowedTools: readonly string[];
}): string | null {
  if (agent.executionMode === "single_shot") {
    return "No modo single-shot o agente não usa tools: ele responde direto e não há nada a aprovar. Use o modo loop e libere tools para a aprovação ter efeito.";
  }
  if (agent.allowedTools.length === 0) {
    return "Este agente não tem tools liberadas: ele responde direto e não há nada a aprovar. Libere tools em “Tools permitidas” para a aprovação ter efeito.";
  }
  return null;
}

export const triggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("webhook"), config: z.object({ endpoint: z.string() }) }),
  z.object({ type: z.literal("cron"), config: z.object({ schedule: z.string() }) }),
  z.object({ type: z.literal("agent"), config: z.object({ agentId: z.string() }) }),
]);

export const agentSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  instructions: z.string(),
  model: z.string(),
  temperature: z.number(),
  executionMode: executionModeSchema,
  defaultPrompt: z.string().nullable(),
  allowedTools: z.array(z.string()),
  requiresApproval: z.boolean(),
  trigger: triggerSchema.nullable(),
  status: z.enum(["active", "inactive"]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type AgentTrigger = z.infer<typeof triggerSchema>;
export type AgentStatus = z.infer<typeof agentSchema>["status"];
export type Agent = z.infer<typeof agentSchema>;

export type CreateAgentPayload = {
  name: string;
  description?: string;
  instructions: string;
  model?: string;
  temperature?: number;
  executionMode?: ExecutionMode;
  defaultPrompt?: string;
  allowedTools?: string[];
  requiresApproval?: boolean;
  trigger?: AgentTrigger;
  status: AgentStatus;
};

export type UpdateAgentPayload = {
  name?: string;
  description?: string | null;
  instructions?: string;
  model?: string;
  temperature?: number;
  executionMode?: ExecutionMode;
  defaultPrompt?: string | null;
  allowedTools?: string[];
  requiresApproval?: boolean;
  trigger?: AgentTrigger | null;
  status?: AgentStatus;
};

export const STATUS_LABEL: Record<AgentStatus, string> = {
  active: "Ativo",
  inactive: "Inativo",
};

const TRIGGER_KIND_LABEL: Record<AgentTrigger["type"], string> = {
  webhook: "Webhook",
  cron: "Cron",
  agent: "Agente",
};

export function triggerKindLabel(trigger: AgentTrigger | null): string {
  if (trigger === null) return "Sem trigger";
  return TRIGGER_KIND_LABEL[trigger.type];
}

/** Endpoint ou agendamento. O trigger `agent` não tem texto próprio: o nome do destino vem da lista de agentes. */
export function triggerTarget(trigger: AgentTrigger | null): string | null {
  if (trigger === null || trigger.type === "agent") return null;
  return trigger.type === "webhook" ? trigger.config.endpoint : trigger.config.schedule;
}
