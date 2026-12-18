/** Erros do agente pessoal (spec 0022); o controller traduz cada um para o status HTTP. */
export class PersonalAiNotConfiguredError extends Error {
  constructor(message = 'O agente pessoal não está configurado (OPENAI_API_KEY ausente).') {
    super(message);
    this.name = 'PersonalAiNotConfiguredError';
  }
}

export class ConsentRequiredError extends Error {
  constructor() {
    super('Aceite o aviso de privacidade antes de usar o agente pessoal.');
    this.name = 'ConsentRequiredError';
  }
}

export class ConversationNotFoundError extends Error {
  constructor() {
    super('Conversa não encontrada.');
    this.name = 'ConversationNotFoundError';
  }
}

export class ApprovalNotFoundError extends Error {
  constructor() {
    super('Aprovação não encontrada.');
    this.name = 'ApprovalNotFoundError';
  }
}

export class ApprovalAlreadyDecidedError extends Error {
  constructor() {
    super('Esta aprovação já foi decidida ou expirou.');
    this.name = 'ApprovalAlreadyDecidedError';
  }
}

export class ItemNotFoundError extends Error {
  constructor(what = 'Item') {
    super(`${what} não encontrado.`);
    this.name = 'ItemNotFoundError';
  }
}

export class AudioTooLargeError extends Error {
  constructor() {
    super('O áudio excede 10 MiB.');
    this.name = 'AudioTooLargeError';
  }
}

export class AudioTypeError extends Error {
  constructor() {
    super('Formato de áudio não suportado. Envie webm, ogg, mp4 ou wav.');
    this.name = 'AudioTypeError';
  }
}

export class NoSpeechError extends Error {
  constructor(message = 'Não foi possível entender nenhuma fala no áudio.') {
    super(message);
    this.name = 'NoSpeechError';
  }
}

export class SpeechProviderError extends Error {
  constructor(message = 'Falha ao processar o áudio. Tente novamente.') {
    super(message);
    this.name = 'SpeechProviderError';
  }
}

export class AudioTurnTimeoutError extends Error {
  constructor() {
    super('A resposta em áudio demorou demais. Tente novamente ou use texto.');
    this.name = 'AudioTurnTimeoutError';
  }
}
