import {
  AGENT_TEMPERATURE_STEP,
  DEFAULT_AGENT_MODEL,
  DEFAULT_AGENT_TEMPERATURE,
  DEFAULT_EXECUTION_MODE,
  DEFAULT_JUDGE_ENABLED,
  DEFAULT_PII_MODE,
  DEFAULT_REQUIRES_APPROVAL,
  INSTRUCTIONS_MAX_LENGTH,
  MAX_AGENT_TEMPERATURE,
  MIN_AGENT_TEMPERATURE,
  type Agent,
  type AgentStatus,
  type AgentTrigger,
  type CreateAgentPayload,
  type ExecutionMode,
  type GithubEvent,
  type PiiMode,
  type UpdateAgentPayload,
} from "./types";

export type TriggerKind = "none" | "webhook" | "cron" | "agent" | "github";

export type AgentFormValues = {
  name: string;
  description: string;
  instructions: string;
  model: string;
  temperature: string;
  executionMode: ExecutionMode;
  status: AgentStatus;
  triggerKind: TriggerKind;
  endpoint: string;
  schedule: string;
  /** Só para trigger agent: o agente que roda ao fim de cada run deste. */
  targetAgentId: string;
  /** Só para trigger github: o evento do repositório que dispara o agente (spec 0015). */
  githubEvent: GithubEvent;
  /** Só para trigger cron: o que o cron envia ao agente a cada disparo (e o RUN usa). */
  defaultPrompt: string;
  /** Ids das tools do catálogo que o agente pode usar. */
  allowedTools: string[];
  /** Exige aprovação do operador antes de qualquer tool executar (spec 0013). */
  requiresApproval: boolean;
  /** Verificação por modelo-juiz na entrada e na saída (spec 0014). */
  judge: boolean;
  /** Tratamento de dados pessoais na saída (spec 0014). */
  pii: PiiMode;
};

export type FormField = keyof AgentFormValues;
export type FormErrors = Partial<Record<FormField, string>>;

export const NAME_MAX_LENGTH = 120;
export const MODEL_MAX_LENGTH = 120;
export const DEFAULT_PROMPT_MAX_LENGTH = 10_000;

export const emptyFormValues: AgentFormValues = {
  name: "",
  description: "",
  instructions: "",
  model: "",
  temperature: formatTemperature(DEFAULT_AGENT_TEMPERATURE),
  executionMode: DEFAULT_EXECUTION_MODE,
  status: "active",
  triggerKind: "none",
  endpoint: "",
  schedule: "",
  targetAgentId: "",
  githubEvent: "issue_opened",
  defaultPrompt: "",
  allowedTools: [],
  requiresApproval: DEFAULT_REQUIRES_APPROVAL,
  judge: DEFAULT_JUDGE_ENABLED,
  pii: DEFAULT_PII_MODE,
};

export function valuesFromAgent(agent: Agent): AgentFormValues {
  return {
    name: agent.name,
    description: agent.description ?? "",
    instructions: agent.instructions,
    model: agent.model,
    temperature: formatTemperature(agent.temperature),
    executionMode: agent.executionMode,
    status: agent.status,
    triggerKind: agent.trigger?.type ?? "none",
    endpoint: agent.trigger?.type === "webhook" ? agent.trigger.config.endpoint : "",
    schedule: agent.trigger?.type === "cron" ? agent.trigger.config.schedule : "",
    targetAgentId: agent.trigger?.type === "agent" ? agent.trigger.config.agentId : "",
    githubEvent: agent.trigger?.type === "github" ? agent.trigger.config.event : "issue_opened",
    defaultPrompt: agent.defaultPrompt ?? "",
    allowedTools: agent.allowedTools,
    requiresApproval: agent.requiresApproval,
    judge: agent.guardrails.judge,
    pii: agent.guardrails.pii,
  };
}

/** Uma casa decimal fixa ("1.0", "0.7"), como a API devolve e o campo exibe. */
export function formatTemperature(value: number): string {
  return value.toFixed(1);
}

/** Aceita vírgula ou ponto. Em branco volta ao padrão; texto inválido vira NaN. */
function parseTemperature(raw: string): number {
  const text = raw.trim().replace(",", ".");
  if (text === "") return DEFAULT_AGENT_TEMPERATURE;
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
}

function isTemperatureStep(value: number): boolean {
  const steps = value / AGENT_TEMPERATURE_STEP;
  return Math.abs(steps - Math.round(steps)) < 1e-9;
}

function isAbsoluteHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** Checagem de formato (5 campos); a API continua sendo a fonte de verdade dos limites de cada campo. */
function looksLikeCron(value: string): boolean {
  const fields = value.split(/\s+/);
  return fields.length === 5 && fields.every((field) => /^[\d*/,-]+$/.test(field));
}

export function validateForm(values: AgentFormValues): FormErrors {
  const errors: FormErrors = {};

  const name = values.name.trim();
  if (name === "") errors.name = "Informe o nome do agente.";
  else if (name.length > NAME_MAX_LENGTH)
    errors.name = `O nome deve ter no máximo ${NAME_MAX_LENGTH} caracteres.`;

  const instructions = values.instructions.trim();
  if (instructions === "") errors.instructions = "Informe as instruções do agente.";
  else if (instructions.length > INSTRUCTIONS_MAX_LENGTH)
    errors.instructions = `As instruções devem ter no máximo ${INSTRUCTIONS_MAX_LENGTH} caracteres.`;

  if (values.model.trim().length > MODEL_MAX_LENGTH) {
    errors.model = `O modelo deve ter no máximo ${MODEL_MAX_LENGTH} caracteres.`;
  }

  const temperature = parseTemperature(values.temperature);
  if (Number.isNaN(temperature)) {
    errors.temperature = "Informe um número de 0.1 a 2.0. Exemplo: 0.7.";
  } else if (temperature < MIN_AGENT_TEMPERATURE || temperature > MAX_AGENT_TEMPERATURE) {
    errors.temperature = "A temperatura deve ficar entre 0.1 e 2.0.";
  } else if (!isTemperatureStep(temperature)) {
    errors.temperature = "Use passos de 0.1. Exemplo: 0.7.";
  }

  if (values.triggerKind === "webhook") {
    const endpoint = values.endpoint.trim();
    if (endpoint === "") errors.endpoint = "Informe o endpoint do webhook.";
    else if (!isAbsoluteHttpUrl(endpoint))
      errors.endpoint = "Use uma URL completa, começando com http:// ou https://.";
  }

  if (values.triggerKind === "agent" && values.targetAgentId === "") {
    errors.targetAgentId = "Selecione o agente de destino.";
  }

  if (values.triggerKind === "cron") {
    const schedule = values.schedule.trim();
    if (schedule === "") errors.schedule = "Informe o agendamento cron.";
    else if (!looksLikeCron(schedule))
      errors.schedule = "Use 5 campos separados por espaço. Exemplo: 0 9 * * 1-5.";

    const defaultPrompt = values.defaultPrompt.trim();
    if (defaultPrompt === "") {
      errors.defaultPrompt =
        "Informe o prompt padrão: é o que o cron envia ao agente a cada disparo.";
    } else if (defaultPrompt.length > DEFAULT_PROMPT_MAX_LENGTH) {
      errors.defaultPrompt = `O prompt padrão deve ter no máximo ${DEFAULT_PROMPT_MAX_LENGTH} caracteres.`;
    }
  }

  return errors;
}

/** Ordem em que os campos aparecem no formulário; usada para focar o primeiro erro. */
export const FIELD_ORDER: FormField[] = [
  "name",
  "description",
  "instructions",
  "model",
  "temperature",
  "executionMode",
  "status",
  "triggerKind",
  "endpoint",
  "schedule",
  "targetAgentId",
  "githubEvent",
  "defaultPrompt",
  "allowedTools",
  "requiresApproval",
  "judge",
  "pii",
];

export function buildTrigger(values: AgentFormValues): AgentTrigger | null {
  if (values.triggerKind === "webhook") {
    return { type: "webhook", config: { endpoint: values.endpoint.trim() } };
  }
  if (values.triggerKind === "cron") {
    return { type: "cron", config: { schedule: values.schedule.trim().split(/\s+/).join(" ") } };
  }
  if (values.triggerKind === "agent") {
    return { type: "agent", config: { agentId: values.targetAgentId } };
  }
  if (values.triggerKind === "github") {
    return { type: "github", config: { event: values.githubEvent } };
  }
  return null;
}

export function buildCreatePayload(values: AgentFormValues): CreateAgentPayload {
  const description = values.description.trim();
  const model = values.model.trim();
  const temperature = parseTemperature(values.temperature);
  const trigger = buildTrigger(values);

  return {
    name: values.name.trim(),
    instructions: values.instructions.trim(),
    status: values.status,
    ...(description === "" ? {} : { description }),
    ...(model === "" ? {} : { model }),
    // No padrão a API já assume 1.0; só envia quando o valor foi alterado.
    ...(temperature === DEFAULT_AGENT_TEMPERATURE ? {} : { temperature }),
    // Loop é o padrão da API; só envia quando o modo foi alterado.
    ...(values.executionMode === DEFAULT_EXECUTION_MODE
      ? {}
      : { executionMode: values.executionMode }),
    ...(trigger === null ? {} : { trigger }),
    // Prompt padrão só existe para agentes cron.
    ...(values.triggerKind === "cron" ? { defaultPrompt: values.defaultPrompt.trim() } : {}),
    // Sem tools é o padrão da API; só envia quando há alguma marcada.
    ...(values.allowedTools.length === 0 ? {} : { allowedTools: values.allowedTools }),
    // Sem aprovação é o padrão da API; só envia quando o agente a exige.
    ...(values.requiresApproval === DEFAULT_REQUIRES_APPROVAL
      ? {}
      : { requiresApproval: values.requiresApproval }),
    // Padrões da API (juiz desligado, PII em "flag"): só envia o que foi alterado.
    ...(values.judge === DEFAULT_JUDGE_ENABLED && values.pii === DEFAULT_PII_MODE
      ? {}
      : { guardrails: { judge: values.judge, pii: values.pii } }),
  };
}

function sameTrigger(a: AgentTrigger | null, b: AgentTrigger | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.type !== b.type) return false;
  return JSON.stringify(a.config) === JSON.stringify(b.config);
}

/**
 * Monta o PATCH só com o que mudou em relação ao agente atual.
 * Descrição vazia vira `null` e "Sem trigger" vira `trigger: null`, que limpam os campos na API.
 * Devolve `{}` quando nada mudou, para o app nem chamar a API.
 */
export function buildUpdatePayload(values: AgentFormValues, agent: Agent): UpdateAgentPayload {
  const payload: UpdateAgentPayload = {};

  const name = values.name.trim();
  if (name !== agent.name) payload.name = name;

  const description = values.description.trim();
  if (description !== (agent.description ?? ""))
    payload.description = description === "" ? null : description;

  const instructions = values.instructions.trim();
  if (instructions !== agent.instructions) payload.instructions = instructions;

  const model = values.model.trim() === "" ? DEFAULT_AGENT_MODEL : values.model.trim();
  if (model !== agent.model) payload.model = model;

  const temperature = parseTemperature(values.temperature);
  if (temperature !== agent.temperature) payload.temperature = temperature;

  if (values.executionMode !== agent.executionMode) payload.executionMode = values.executionMode;

  if (values.status !== agent.status) payload.status = values.status;

  const trigger = buildTrigger(values);
  if (!sameTrigger(trigger, agent.trigger)) payload.trigger = trigger;

  if (values.triggerKind === "cron") {
    const defaultPrompt = values.defaultPrompt.trim();
    if (defaultPrompt !== (agent.defaultPrompt ?? "")) payload.defaultPrompt = defaultPrompt;
  } else if (agent.trigger?.type === "cron" && agent.defaultPrompt !== null) {
    // Saiu do cron: o prompt padrão deixa de ter função e é limpo.
    payload.defaultPrompt = null;
  }

  if (!sameSet(values.allowedTools, agent.allowedTools)) payload.allowedTools = values.allowedTools;

  if (values.requiresApproval !== agent.requiresApproval)
    payload.requiresApproval = values.requiresApproval;

  const guardrails: Partial<Agent["guardrails"]> = {};
  if (values.judge !== agent.guardrails.judge) guardrails.judge = values.judge;
  if (values.pii !== agent.guardrails.pii) guardrails.pii = values.pii;
  if (Object.keys(guardrails).length > 0) payload.guardrails = guardrails;

  return payload;
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((item) => b.includes(item));
}

const API_FIELD_BY_NAME: Record<string, FormField> = {
  name: "name",
  description: "description",
  instructions: "instructions",
  model: "model",
  temperature: "temperature",
  executionMode: "executionMode",
  defaultPrompt: "defaultPrompt",
  allowedTools: "allowedTools",
  requiresApproval: "requiresApproval",
  status: "status",
  trigger: "triggerKind",
};

/**
 * A API devolve erros de validação como "campo: mensagem". Associa cada um ao campo do formulário;
 * o que não der para associar volta em `unmapped` para aparecer como resumo.
 */
export function mapApiValidationErrors(
  messages: string[],
  triggerKind: TriggerKind,
): { fieldErrors: FormErrors; unmapped: string[] } {
  const fieldErrors: FormErrors = {};
  const unmapped: string[] = [];

  for (const message of messages) {
    const separator = message.indexOf(": ");
    const rawField = separator === -1 ? "" : message.slice(0, separator);
    const text = separator === -1 ? message : message.slice(separator + 2);

    let field: FormField | undefined;
    if (rawField.startsWith("trigger.config.")) {
      field =
        triggerKind === "cron"
          ? "schedule"
          : triggerKind === "agent"
            ? "targetAgentId"
            : triggerKind === "github"
              ? "githubEvent"
              : "endpoint";
    } else {
      field = API_FIELD_BY_NAME[rawField];
    }

    if (field === undefined || fieldErrors[field] !== undefined) unmapped.push(message);
    else fieldErrors[field] = text;
  }

  return { fieldErrors, unmapped };
}
