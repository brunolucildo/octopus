import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../../db/database.js';
import { apiKeys, type ApiKeyRow } from '../../../db/schema.js';
import type { ApiKeysRepository } from '../application/ports/api-keys.repository.js';
import type { ApiKey } from '../domain/api-key.js';

function toApiKey(row: ApiKeyRow): ApiKey {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    prefix: row.prefix,
    secretHash: row.secretHash,
    createdAt: row.createdAt,
    revokedAt: row.revokedAt,
    lastUsedAt: row.lastUsedAt,
  };
}

@Injectable()
export class DrizzleApiKeysRepository implements ApiKeysRepository {
  constructor(
    @InjectDrizzle()
    private readonly db: Database,
  ) {}

  async create(key: ApiKey): Promise<ApiKey> {
    const [row] = await this.db.insert(apiKeys).values(key).returning();
    if (!row) throw new Error('Falha ao criar a chave de API.');
    return toApiKey(row);
  }

  async listByUserId(userId: string): Promise<ApiKey[]> {
    const rows = await this.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.userId, userId))
      .orderBy(desc(apiKeys.createdAt));
    return rows.map(toApiKey);
  }

  async countActiveByUserId(userId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(apiKeys)
      .where(and(eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)));
    return row?.count ?? 0;
  }

  async findActiveBySecretHash(secretHash: string): Promise<ApiKey | null> {
    const [row] = await this.db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.secretHash, secretHash), isNull(apiKeys.revokedAt)))
      .limit(1);
    return row ? toApiKey(row) : null;
  }

  async revokeByIdForUser(id: string, userId: string, at: Date): Promise<boolean> {
    // Idempotente no efeito: só marca revokedAt se ainda estiver ativa; mas precisamos
    // saber se a chave existe e pertence ao usuário (ativa ou já revogada).
    const [owned] = await this.db
      .select({ id: apiKeys.id, revokedAt: apiKeys.revokedAt })
      .from(apiKeys)
      .where(and(eq(apiKeys.id, id), eq(apiKeys.userId, userId)))
      .limit(1);
    if (!owned) return false;
    if (owned.revokedAt === null) {
      await this.db
        .update(apiKeys)
        .set({ revokedAt: at })
        .where(and(eq(apiKeys.id, id), eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)));
    }
    return true;
  }

  async touchLastUsedAt(id: string, at: Date): Promise<void> {
    await this.db.update(apiKeys).set({ lastUsedAt: at }).where(eq(apiKeys.id, id));
  }
}