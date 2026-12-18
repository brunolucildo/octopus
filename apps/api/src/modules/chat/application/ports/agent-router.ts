/** Uma opção de destino: só nome e descrição saem da API (R8); `instructions` nunca. */
export type RouteOption = { name: string; description: string | null };

/**
 * Decide qual agente responde a uma mensagem (spec 0019, R8/R9). A implementação real é o Jev (`Choice` da
 * TypeSafe); o estado enviado é só a mensagem atual.
 */
export interface AgentRouter {
  /** A chave do serviço está configurada? Sem ela o chat responde 503 antes de reservar vaga. */
  isConfigured(): boolean;
  /**
   * Devolve o `name` da opção de maior probabilidade. Falha, timeout ou resposta fora do contrato lançam
   * `ChatRouterUnavailableError`.
   */
  choose(message: string, options: readonly RouteOption[]): Promise<string>;
}

export const AGENT_ROUTER = Symbol('AGENT_ROUTER');
