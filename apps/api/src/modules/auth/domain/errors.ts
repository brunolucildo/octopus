export class InvalidCredentialsError extends Error {
  constructor() {
    super('E-mail ou senha inválidos.');
    this.name = 'InvalidCredentialsError';
  }
}

export class SignupNotAllowedError extends Error {
  constructor() {
    super('Cadastro não autorizado.');
    this.name = 'SignupNotAllowedError';
  }
}

export class EmailAlreadyRegisteredError extends Error {
  constructor() {
    super('Não foi possível criar a conta.');
    this.name = 'EmailAlreadyRegisteredError';
  }
}

export class TooManyAttemptsError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('Muitas tentativas. Tente novamente em instantes.');
    this.name = 'TooManyAttemptsError';
  }
}

export class ApiKeyLimitReachedError extends Error {
  constructor(limit: number) {
    super(`Limite de ${limit} chaves de API ativas atingido. Revogue uma chave antes de criar outra.`);
    this.name = 'ApiKeyLimitReachedError';
  }
}
