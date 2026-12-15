export class AgentNotFoundError extends Error {
  constructor(id: string) {
    super(`Agente não encontrado: ${id}`);
    this.name = 'AgentNotFoundError';
  }
}

export class AgentNameConflictError extends Error {
  constructor(name: string) {
    super(`Já existe um agente com o nome "${name}".`);
    this.name = 'AgentNameConflictError';
  }
}

export class AgentValidationError extends Error {
  readonly details: string[];

  constructor(details: string[]) {
    super('Dados inválidos para agente.');
    this.name = 'AgentValidationError';
    this.details = details;
  }
}

export class AgentInactiveError extends Error {
  constructor() {
    super('Ative o agente para executá-lo.');
    this.name = 'AgentInactiveError';
  }
}

export class RunTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`A execução excedeu o tempo limite de ${Math.round(timeoutMs / 1000)} s.`);
    this.name = 'RunTimeoutError';
  }
}

export class MissingProviderKeyError extends Error {
  constructor() {
    super('Chave da OpenAI não configurada no servidor (OPENAI_API_KEY).');
    this.name = 'MissingProviderKeyError';
  }
}

/** Falha de uma tool; a mensagem é devolvida ao modelo, então não pode conter segredo. */
export class ToolExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolExecutionError';
  }
}

export class AgentMissingDefaultPromptError extends Error {
  constructor() {
    super('Cadastre o prompt padrão do agente (Editar) para executá-lo.');
    this.name = 'AgentMissingDefaultPromptError';
  }
}

export class InvalidLoopTransitionError extends Error {
  constructor(
    readonly from: string,
    readonly to: string,
  ) {
    super(`Transição inválida do loop: ${from} → ${to}.`);
    this.name = 'InvalidLoopTransitionError';
  }
}

export class MemoryNotFoundError extends Error {
  constructor(id: string) {
    super(`Memória não encontrada: ${id}`);
    this.name = 'MemoryNotFoundError';
  }
}

export class RunNotAwaitingApprovalError extends Error {
  constructor() {
    super('Este run não está aguardando aprovação.');
    this.name = 'RunNotAwaitingApprovalError';
  }
}

export class RunApprovalAgentInactiveError extends Error {
  constructor() {
    super('Ative o agente para aprovar o run.');
    this.name = 'RunApprovalAgentInactiveError';
  }
}

export class RunNotFoundError extends Error {
  constructor(id: string) {
    super(`Run não encontrado: ${id}`);
    this.name = 'RunNotFoundError';
  }
}
