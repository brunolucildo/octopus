import { Inject, Injectable } from '@nestjs/common';
import { toApiKeyView, type ApiKeyView } from '../../domain/api-key.js';
import { API_KEYS_REPOSITORY, type ApiKeysRepository } from '../ports/api-keys.repository.js';

@Injectable()
export class ListApiKeysUseCase {
  constructor(@Inject(API_KEYS_REPOSITORY) private readonly apiKeys: ApiKeysRepository) {}

  async execute(userId: string): Promise<ApiKeyView[]> {
    const keys = await this.apiKeys.listByUserId(userId);
    return keys.map(toApiKeyView);
  }
}
