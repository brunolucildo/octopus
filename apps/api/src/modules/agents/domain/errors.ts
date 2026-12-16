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

/** Limite de execuções por usuário, simultâneas ou de aprovações pendentes (spec 0014); vira `429` com `Retry-After`. */
export class RunLimitExceededError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super(message);
    this.name = 'RunLimitExceededError';
  }
}

/** A entrada de um run manual foi barrada por um guardrail (spec 0014); vira `422` e nenhum run é criado. */
export class GuardrailBlockedError extends Error {
  constructor(readonly rule: string) {
    super(`Entrada bloqueada por política de segurança (${rule}).`);
    this.name = 'GuardrailBlockedError';
  }
}

/** O receptor de webhook do GitHub está sem `GITHUB_WEBHOOK_SECRET` ou `GITHUB_REPOSITORY` válidos; vira `503`. */
export class GithubWebhookNotConfiguredError extends Error {
  constructor() {
    super('Webhook do GitHub não configurado.');
    this.name = 'GithubWebhookNotConfiguredError';
  }
}

/** Assinatura `X-Hub-Signature-256` ausente ou inválida; vira `401`. */
export class GithubWebhookSignatureError extends Error {
  constructor() {
    super('Assinatura inválida.');
    this.name = 'GithubWebhookSignatureError';
  }
}

/** Corpo ausente (sem `application/json`) ou acima de 1 MiB (`tooLarge`); vira `400` ou `413`. */
export class GithubWebhookPayloadError extends Error {
  constructor(readonly tooLarge: boolean) {
    super(tooLarge ? 'Corpo grande demais.' : 'Corpo inválido.');
    this.name = 'GithubWebhookPayloadError';
  }
}

/** Não há vaga para os runs disparados pelo GitHub (R29); vira `503`, e o GitHub pode reenviar a entrega. */
export class GithubWebhookBusyError extends Error {
  constructor() {
    super('Runs do GitHub em andamento demais.');
    this.name = 'GithubWebhookBusyError';
  }
}
