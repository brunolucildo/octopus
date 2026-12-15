import type { AuthUser } from '../../domain/user.js';

/** Resolve o usuário de uma sessão; `null` para token ausente, inválido, revogado ou expirado. */
export interface SessionAuthenticator {
  authenticate(token: string): Promise<AuthUser | null>;
}

export const SESSION_AUTHENTICATOR = Symbol('SESSION_AUTHENTICATOR');
