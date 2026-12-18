import type { ApiKeysRepository } from '../../src/modules/auth/application/ports/api-keys.repository.js';
import type { ApiKey } from '../../src/modules/auth/domain/api-key.js';

/** Repositório em memória para e2e: isolamento por usuário e estado de revogação. */
export class InMemoryApiKeysRepository implements ApiKeysRepository {
  readonly keys = new Map<string, ApiKey>();

  async create(key: ApiKey): Promise<ApiKey> {
    const stored = { ...key };
    this.keys.set(stored.id, stored);
    return stored;
  }

  async listByUserId(userId: string): Promise<ApiKey[]> {
    return [...this.keys.values()]
      .filter((key) => key.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async countActiveByUserId(userId: string): Promise<number> {
    return [...this.keys.values()].filter((key) => key.userId === userId && key.revokedAt === null).length;
  }

  async findActiveBySecretHash(secretHash: string): Promise<ApiKey | null> {
    return [...this.keys.values()].find((key) => key.secretHash === secretHash && key.revokedAt === null) ?? null;
  }

  async revokeByIdForUser(id: string, userId: string, at: Date): Promise<boolean> {
    const key = this.keys.get(id);
    if (!key || key.userId !== userId) return false;
    if (key.revokedAt === null) this.keys.set(id, { ...key, revokedAt: at });
    return true;
  }

  async touchLastUsedAt(id: string, at: Date): Promise<void> {
    const key = this.keys.get(id);
    if (key) this.keys.set(id, { ...key, lastUsedAt: at });
  }
}