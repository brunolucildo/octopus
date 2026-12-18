import { Inject, Injectable, Logger } from '@nestjs/common';
import { toAuthUser, type AuthUser } from '../../domain/user.js';
import { AUTH_CLOCK, type AuthClock } from '../auth-runtime.js';
import { API_KEY_TOKENS, type ApiKeyTokens } from '../ports/api-key-tokens.js';
import { API_KEYS_REPOSITORY, type ApiKeysRepository } from '../ports/api-keys.repository.js';
import { USERS_REPOSITORY, type UsersRepository } from '../ports/users.repository.js';

export type ApiKeyAuthResult = { user: AuthUser; apiKeyId: string; prefix: string };

@Injectable()
export class AuthenticateApiKeyUseCase {
  private readonly logger = new Logger(AuthenticateApiKeyUseCase.name);

  constructor(
    @Inject(API_KEYS_REPOSITORY) private readonly apiKeys: ApiKeysRepository,
    @Inject(API_KEY_TOKENS) private readonly tokens: ApiKeyTokens,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(AUTH_CLOCK) private readonly clock: AuthClock,
  ) {}

  async execute(secret: string): Promise<ApiKeyAuthResult | null> {
    if (secret === '') return null;
    const key = await this.apiKeys.findActiveBySecretHash(this.tokens.hash(secret));
    if (key === null) return null;

    const user = await this.users.findById(key.userId);
    if (user === null) return null;

    // Best-effort (R14): falha ao atualizar não bloqueia a autenticação.
    void this.apiKeys.touchLastUsedAt(key.id, new Date(this.clock())).catch((error: unknown) => {
      const errorType = error instanceof Error ? error.name : typeof error;
      this.logger.warn({ event: 'auth.api_key.last_used_failed', apiKeyId: key.id, errorType });
    });

    // R12: só metadados seguros — nunca o segredo, o hash nem o header Authorization.
    this.logger.log({
      event: 'auth.api_key.authenticated',
      userId: user.id,
      apiKeyId: key.id,
      prefix: key.prefix,
      outcome: 'ok',
    });

    return { user: toAuthUser(user), apiKeyId: key.id, prefix: key.prefix };
  }
}
