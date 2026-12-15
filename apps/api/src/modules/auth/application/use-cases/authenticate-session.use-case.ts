import { Inject, Injectable } from '@nestjs/common';
import { toAuthUser, type AuthUser } from '../../domain/user.js';
import { AUTH_CLOCK, type AuthClock } from '../auth-runtime.js';
import type { SessionAuthenticator } from '../ports/session-authenticator.js';
import { SESSION_TOKENS, type SessionTokens } from '../ports/session-tokens.js';
import { SESSIONS_REPOSITORY, type SessionsRepository } from '../ports/sessions.repository.js';
import { USERS_REPOSITORY, type UsersRepository } from '../ports/users.repository.js';

@Injectable()
export class AuthenticateSessionUseCase implements SessionAuthenticator {
  constructor(
    @Inject(SESSIONS_REPOSITORY) private readonly sessions: SessionsRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(SESSION_TOKENS) private readonly tokens: SessionTokens,
    @Inject(AUTH_CLOCK) private readonly clock: AuthClock,
  ) {}

  async authenticate(token: string): Promise<AuthUser | null> {
    if (token === '') return null;
    const session = await this.sessions.findActive(this.tokens.hash(token), new Date(this.clock()));
    if (session === null) return null;
    const user = await this.users.findById(session.userId);
    return user === null ? null : toAuthUser(user);
  }
}
