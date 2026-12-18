import { Inject, Injectable, Logger } from '@nestjs/common';
import { AUTH_CLOCK, type AuthClock } from '../auth-runtime.js';
import { API_KEYS_REPOSITORY, type ApiKeysRepository } from '../ports/api-keys.repository.js';

@Injectable()
export class RevokeApiKeyUseCase {
  private readonly logger = new Logger(RevokeApiKeyUseCase.name);

  constructor(
    @Inject(API_KEYS_REPOSITORY) private readonly apiKeys: ApiKeysRepository,
    @Inject(AUTH_CLOCK) private readonly clock: AuthClock,
  ) {}

  /** @returns true quando a chave existia e pertencia ao usuário (revogada ou já revogada). */
  async execute(id: string, userId: string): Promise<boolean> {
    const revoked = await this.apiKeys.revokeByIdForUser(id, userId, new Date(this.clock()));
    // R12: só metadados seguros — nunca o segredo, o hash nem o header Authorization.
    this.logger.log({
      event: 'auth.api_key.revoked',
      userId,
      apiKeyId: id,
      outcome: revoked ? 'ok' : 'not_found',
    });
    return revoked;
  }
}
