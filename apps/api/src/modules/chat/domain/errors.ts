/** Nenhum agente pode responder pelo chat (R7 → 409). */
export class NoEligibleAgentsError extends Error {
  constructor() {
    super('Nenhum agente disponível para o chat. Ative um agente manual sem “Exigir aprovação”.');
    this.name = 'NoEligibleAgentsError';
  }
}

/** `TYPESAFE_API_KEY` ausente no servidor (R9 → 503). */
export class ChatRouterNotConfiguredError extends Error {
  constructor() {
    super('Roteamento do chat indisponível: a chave da TypeSafe (TYPESAFE_API_KEY) não está configurada no servidor.');
    this.name = 'ChatRouterNotConfiguredError';
  }
}

/** O Jev falhou, demorou demais ou respondeu fora do contrato (R9 → 502). Nunca carrega o corpo da resposta. */
export class ChatRouterUnavailableError extends Error {
  constructor() {
    super('Não foi possível escolher um agente agora: o serviço de roteamento (Jev) não respondeu. Tente novamente.');
    this.name = 'ChatRouterUnavailableError';
  }
}
