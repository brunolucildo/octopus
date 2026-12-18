export type IssuedApiKeySecret = { secret: string; secretHash: string; prefix: string };

export interface ApiKeyTokens {
  /** Gera segredo opaco (prefixo + aleatório) e devolve o hash para persistência. */
  generate(): IssuedApiKeySecret;
  /** Hash determinístico para lookup (sha256). */
  hash(secret: string): string;
}

export const API_KEY_TOKENS = Symbol('API_KEY_TOKENS');
