import { Inject, Injectable } from '@nestjs/common';
import { SESSION_PURGE_GRACE_MS, type AuthConfig } from '../../domain/auth-config.js';
import { InvalidCredentialsError, TooManyAttemptsError } from '../../domain/errors.js';
import { normalizeEmail, toAuthUser, type AuthUser } from '../../domain/user.js';
import { AUTH_CLOCK, AUTH_CONFIG, AUTH_LIMITERS, type AuthClock, type AuthLimiters } from '../auth-runtime.js';
import { PASSWORD_HASHER, type PasswordHasher } from '../ports/password-hasher.js';
import { SESSION_TOKENS, type SessionTokens } from '../ports/session-tokens.js';
import { SESSIONS_REPOSITORY, type SessionsRepository } from '../ports/sessions.repository.js';
import { USERS_REPOSITORY, type UsersRepository } from '../ports/users.repository.js';

export type LoginInput = { email: string; password: string };
export type LoginResult = { token: string; expiresAt: Date; user: AuthUser };

@Injectable()
export class LoginUseCase {
  private dummyHash: Promise<string> | null = null;

  constructor(
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(SESSIONS_REPOSITORY) private readonly sessions: SessionsRepository,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasher,
    @Inject(SESSION_TOKENS) private readonly tokens: SessionTokens,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
    @Inject(AUTH_LIMITERS) private readonly limiters: AuthLimiters,
    @Inject(AUTH_CLOCK) private readonly clock: AuthClock,
  ) {}

  async execute(input: LoginInput, ip: string): Promise<LoginResult> {
    const email = normalizeEmail(input.email);
    const pairKey = `${email}|${ip}`;
    const retryAfter = Math.max(
      this.limiters.loginPair.retryAfterSeconds(pairKey),
      this.limiters.loginIp.retryAfterSeconds(ip),
    );
    if (retryAfter > 0) throw new TooManyAttemptsError(retryAfter);

    const user = await this.users.findByEmail(email);
    // Conta inexistente também paga o custo do hash: sem canal de tempo que revele quem tem conta (R3).
    const valid = await this.hasher.verify(input.password, user?.passwordHash ?? (await this.getDummyHash()));
    if (user === null || !valid) {
      this.limiters.loginPair.record(pairKey);
      this.limiters.loginIp.record(ip);
      throw new InvalidCredentialsError();
    }
    this.limiters.loginPair.reset(pairKey);

    const now = this.clock();
    const { token, tokenHash } = this.tokens.generate();
    const expiresAt = new Date(now + this.config.sessionTtlMs);
    await this.sessions.create({ id: tokenHash, userId: user.id, createdAt: new Date(now), expiresAt, revokedAt: null });
    // Expurgo oportunista: falha aqui não atrapalha o login.
    void this.sessions.purgeExpired(new Date(now - SESSION_PURGE_GRACE_MS)).catch(() => undefined);
    return { token, expiresAt, user: toAuthUser(user) };
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= this.hasher.hash('senha-descartavel-para-igualar-o-tempo');
    return this.dummyHash;
  }
}
