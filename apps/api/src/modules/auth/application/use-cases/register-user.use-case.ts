import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { AuthConfig } from '../../domain/auth-config.js';
import { EmailAlreadyRegisteredError, SignupNotAllowedError, TooManyAttemptsError } from '../../domain/errors.js';
import { normalizeEmail, toAuthUser, type AuthUser } from '../../domain/user.js';
import { AUTH_CLOCK, AUTH_CONFIG, AUTH_LIMITERS, type AuthClock, type AuthLimiters } from '../auth-runtime.js';
import { PASSWORD_HASHER, type PasswordHasher } from '../ports/password-hasher.js';
import { USERS_REPOSITORY, type UsersRepository } from '../ports/users.repository.js';

export type RegisterUserInput = { email: string; password: string; name: string | null };

@Injectable()
export class RegisterUserUseCase {
  constructor(
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasher,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
    @Inject(AUTH_LIMITERS) private readonly limiters: AuthLimiters,
    @Inject(AUTH_CLOCK) private readonly clock: AuthClock,
  ) {}

  /** A allowlist vem antes de qualquer consulta: e-mail fora dela recebe o mesmo `403`, exista ou não conta. */
  async execute(input: RegisterUserInput, ip: string): Promise<AuthUser> {
    const retryAfter = this.limiters.registerIp.retryAfterSeconds(ip);
    if (retryAfter > 0) throw new TooManyAttemptsError(retryAfter);
    this.limiters.registerIp.record(ip);

    const email = normalizeEmail(input.email);
    if (!this.config.signupAllowlist.allows(email)) throw new SignupNotAllowedError();
    if ((await this.users.findByEmail(email)) !== null) throw new EmailAlreadyRegisteredError();

    const user = await this.users.create({
      id: randomUUID(),
      email,
      name: input.name,
      passwordHash: await this.hasher.hash(input.password),
      createdAt: new Date(this.clock()),
    });
    return toAuthUser(user);
  }
}
