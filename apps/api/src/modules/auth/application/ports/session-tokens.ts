export type IssuedToken = { token: string; tokenHash: string };

export interface SessionTokens {
  /** Token aleatório não adivinhável e o hash que fica guardado. */
  generate(): IssuedToken;
  hash(token: string): string;
}

export const SESSION_TOKENS = Symbol('SESSION_TOKENS');
