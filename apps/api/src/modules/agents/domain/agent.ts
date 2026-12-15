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

export type AgentTrigger = WebhookTrigger | CronTrigger | AgentChainTrigger;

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
  trigger?: AgentTrigger | null;
  status?: AgentStatus;
};
