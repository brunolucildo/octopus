import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { API_KEY_MAX_ACTIVE_PER_USER, toApiKeyView, type CreatedApiKey } from '../../domain/api-key.js';
import { ApiKeyLimitReachedError } from '../../domain/errors.js';
import { AUTH_CLOCK, type AuthClock } from '../auth-runtime.js';
import { API_KEY_TOKENS, type ApiKeyTokens } from '../ports/api-key-tokens.js';
import { API_KEYS_REPOSITORY, type ApiKeysRepository } from '../ports/api-keys.repository.js';

export type CreateApiKeyInput = { userId: string; name: string };

@Injectable()
export class CreateApiKeyUseCase {
  private readonly logger = new Logger(CreateApiKeyUseCase.name);

  constructor(
    @Inject(API_KEYS_REPOSITORY) private readonly apiKeys: ApiKeysRepository,
    @Inject(API_KEY_TOKENS) private readonly tokens: ApiKeyTokens,
    @Inject(AUTH_CLOCK) private readonly clock: AuthClock,
  ) {}

  async execute(input: CreateApiKeyInput): Promise<CreatedApiKey> {
    const activeCount = await this.apiKeys.countActiveByUserId(input.userId);
    if (activeCount >= API_KEY_MAX_ACTIVE_PER_USER) {
      throw new ApiKeyLimitReachedError(API_KEY_MAX_ACTIVE_PER_USER);
    }

    const now = new Date(this.clock());
    const { secret, secretHash, prefix } = this.tokens.generate();
    const created = await this.apiKeys.create({
      id: randomUUID(),
      userId: input.userId,
      name: input.name,
      prefix,
      secretHash,
      createdAt: now,
      revokedAt: null,
      lastUsedAt: null,
    });

    // R12: só metadados seguros — nunca o segredo, o hash nem o header Authorization.
    this.logger.log({
      event: 'auth.api_key.created',
      userId: input.userId,
      apiKeyId: created.id,
      prefix: created.prefix,
      outcome: 'ok',
    });

    return { ...toApiKeyView(created), secret };
  }
}
