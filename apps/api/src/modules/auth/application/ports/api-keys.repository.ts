import type { ApiKey } from '../../domain/api-key.js';

export interface ApiKeysRepository {
  create(key: ApiKey): Promise<ApiKey>;
  listByUserId(userId: string): Promise<ApiKey[]>;
  countActiveByUserId(userId: string): Promise<number>;
  findActiveBySecretHash(secretHash: string): Promise<ApiKey | null>;
  /** Revoga a chave do próprio usuário. Retorna true se a chave existia e pertencia ao usuário. */
  revokeByIdForUser(id: string, userId: string, at: Date): Promise<boolean>;
  touchLastUsedAt(id: string, at: Date): Promise<void>;
}

export const API_KEYS_REPOSITORY = Symbol('API_KEYS_REPOSITORY');
