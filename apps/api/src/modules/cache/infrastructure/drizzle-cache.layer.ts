import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, gt, lte, sql } from 'drizzle-orm';
import type { Database } from '../../../db/database.js';
import { cacheEntries } from '../../../db/schema.js';
import type { CacheEntryMeta, CacheLayer, CacheStored } from '../application/ports/cache-layer.js';
import type { CacheNamespace } from '../domain/cache-constants.js';

/** L2: Postgres. Leitura sempre filtra `expires_at > now()`; a limpeza física é oportunista. */
@Injectable()
export class DrizzleCacheLayer implements CacheLayer {
  constructor(
    @InjectDrizzle()
    private readonly db: Database,
  ) {}

  async get(namespace: CacheNamespace, keyHash: string): Promise<CacheStored | null> {
    const [row] = await this.db
      .select({ value: cacheEntries.value, expiresAt: cacheEntries.expiresAt })
      .from(cacheEntries)
      .where(
        and(
          eq(cacheEntries.namespace, namespace),
          eq(cacheEntries.keyHash, keyHash),
          gt(cacheEntries.expiresAt, sql`now()`),
        ),
      )
      .limit(1);
    if (!row) return null;
    return { value: row.value, remainingSeconds: Math.max(0, (row.expiresAt.getTime() - Date.now()) / 1000) };
  }

  async set(
    namespace: CacheNamespace,
    keyHash: string,
    value: unknown,
    ttlSeconds: number,
    meta: CacheEntryMeta,
  ): Promise<void> {
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    await this.db
      .insert(cacheEntries)
      .values({ namespace, keyHash, value, agentId: meta.ownerAgentId, expiresAt })
      .onConflictDoUpdate({
        target: [cacheEntries.namespace, cacheEntries.keyHash],
        set: { value, agentId: meta.ownerAgentId, createdAt: sql`now()`, expiresAt },
      });
  }

  async purgeExpired(limit: number): Promise<number> {
    const expired = this.db
      .select({ namespace: cacheEntries.namespace, keyHash: cacheEntries.keyHash })
      .from(cacheEntries)
      .where(lte(cacheEntries.expiresAt, sql`now()`))
      .orderBy(cacheEntries.expiresAt)
      .limit(limit);
    const removed = await this.db
      .delete(cacheEntries)
      .where(sql`(${cacheEntries.namespace}, ${cacheEntries.keyHash}) in (${expired})`)
      .returning({ keyHash: cacheEntries.keyHash });
    return removed.length;
  }
}
