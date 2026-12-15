import { Inject, Injectable } from '@nestjs/common';
import { AUTH_CLOCK, type AuthClock } from '../auth-runtime.js';
import { SESSION_TOKENS, type SessionTokens } from '../ports/session-tokens.js';
import { SESSIONS_REPOSITORY, type SessionsRepository } from '../ports/sessions.repository.js';

@Injectable()
export class LogoutUseCase {
  constructor(
    @Inject(SESSIONS_REPOSITORY) private readonly sessions: SessionsRepository,
    @Inject(SESSION_TOKENS) private readonly tokens: SessionTokens,
    @Inject(AUTH_CLOCK) private readonly clock: AuthClock,
  ) {}

  /** Revoga no servidor: a credencial antiga deixa de valer mesmo antes de expirar (R7). */
  async execute(token: string): Promise<void> {
    if (token === '') return;
    await this.sessions.revoke(this.tokens.hash(token), new Date(this.clock()));
  }
}
