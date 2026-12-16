export const AGENT_STATUSES = ['active', 'inactive'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const DEFAULT_AGENT_MODEL = 'gpt-4.1-mini';

/**
 * Modo de execução do run: `single_shot` faz uma única chamada ao modelo, sem tools, e a resposta é a saída;
 * `loop` roda o loop do agente (perceber, raciocinar, agir, observar, iterar), com tools. Padrão `loop`.
 */
export const EXECUTION_MODES = ['single_shot', 'loop'] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];
export const DEFAULT_EXECUTION_MODE: ExecutionMode = 'loop';

export const DEFAULT_REQUIRES_APPROVAL = false;

/**
 * Dados pessoais na saída (spec 0014, R31): `off` não olha, `flag` só marca o run (padrão), `redact` troca por
 * `[PII]` e `block` falha o run com `guardrail_blocked`.
 */
export const PII_MODES = ['off', 'flag', 'redact', 'block'] as const;
export type PiiMode = (typeof PII_MODES)[number];

/** Guardrails configuráveis por agente. `judge` liga a verificação por modelo-juiz (consome tokens). */
export type AgentGuardrails = {
  judge: boolean;
  pii: PiiMode;
};

export const DEFAULT_AGENT_GUARDRAILS: AgentGuardrails = { judge: false, pii: 'flag' };

/** Temperatura do modelo: de 0.1 a 2.0, em passos de 0.1, padrão 1.0. */
export const MIN_AGENT_TEMPERATURE = 0.1;
export const MAX_AGENT_TEMPERATURE = 2;
export const AGENT_TEMPERATURE_STEP = 0.1;
export const DEFAULT_AGENT_TEMPERATURE = 1;

export type WebhookTrigger = {
  type: 'webhook';
  config: {
    endpoint: string;
  };
};

export type CronTrigger = {
  type: 'cron';
  config: {
    schedule: string;
  };
};

/** Ao fim de um run `completed` deste agente, o agente de destino roda com a saída como entrada (spec 0007). */
export type AgentChainTrigger = {
  type: 'agent';
  config: {
    agentId: string;
  };
};

export const GITHUB_TRIGGER_EVENTS = ['issue_opened', 'pull_request_opened'] as const;
export type GithubTriggerEvent = (typeof GITHUB_TRIGGER_EVENTS)[number];

/** O agente roda quando o GitHub avisa uma issue aberta ou um PR aberto/pronto para revisão (spec 0015, R13). */
export type GithubTrigger = {
  type: 'github';
  config: {
    event: GithubTriggerEvent;
  };
};

export type AgentTrigger = WebhookTrigger | CronTrigger | AgentChainTrigger | GithubTrigger;

export type Agent = {
  id: string;
  name: string;
  description: string | null;
  instructions: string;
  model: string;
  temperature: number;
  executionMode: ExecutionMode;
  /** Pergunta que o cron envia ao agente a cada disparo; também é a entrada do RUN manual de agentes cron. */
  defaultPrompt: string | null;
  /** Ids das tools do catálogo que este agente pode usar; vazio = nenhuma. */
  allowedTools: string[];
  /** Com `true`, nenhuma tool executa sem o operador aprovar a proposta do run (spec 0013). */
  requiresApproval: boolean;
  guardrails: AgentGuardrails;
  trigger: AgentTrigger | null;
  status: AgentStatus;
  createdAt: Date;
  updatedAt: Date;
};

export type CreateAgentInput = {
  name: string;
  description?: string | null;
  instructions: string;
  model?: string;
  temperature?: number;
  executionMode?: ExecutionMode;
  defaultPrompt?: string | null;
  allowedTools?: string[];
  requiresApproval?: boolean;
  guardrails?: Partial<AgentGuardrails>;
  trigger?: AgentTrigger | null;
  status?: AgentStatus;
};

export type UpdateAgentInput = {
  name?: string;
  description?: string | null;
  instructions?: string;
  model?: string;
  temperature?: number;
  executionMode?: ExecutionMode;
  defaultPrompt?: string | null;
  allowedTools?: string[];
  requiresApproval?: boolean;
  guardrails?: Partial<AgentGuardrails>;
  trigger?: AgentTrigger | null;
  status?: AgentStatus;
};
