/** `id` é o hash do token de sessão: o token em si nunca é guardado. */
export type StoredSession = {
  id: string;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
};

export interface SessionsRepository {
  create(session: StoredSession): Promise<void>;
  /** Sessão não revogada e ainda dentro do prazo. */
  findActive(id: string, now: Date): Promise<StoredSession | null>;
  revoke(id: string, at: Date): Promise<void>;
  /** Remove as sessões que venceram antes de `olderThan`; devolve quantas. */
  purgeExpired(olderThan: Date): Promise<number>;
}

export const SESSIONS_REPOSITORY = Symbol('SESSIONS_REPOSITORY');
