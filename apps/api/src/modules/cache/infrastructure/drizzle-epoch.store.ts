import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../../../db/database.js';
import { cacheEpochs } from '../../../db/schema.js';
import type { EpochStore } from '../application/ports/epoch-store.js';
import type { CacheNamespace } from '../domain/cache-constants.js';

/** Época de cada namespace na tabela `cache_epochs` (fonte durável; o espelho em memória fica no `EpochRegistry`). */
@Injectable()
export class DrizzleEpochStore implements EpochStore {
  constructor(
    @InjectDrizzle()
    private readonly db: Database,
  ) {}

  async load(namespace: CacheNamespace): Promise<number | null> {
    const [row] = await this.db
      .select({ epoch: cacheEpochs.epoch })
      .from(cacheEpochs)
      .where(eq(cacheEpochs.namespace, namespace))
      .limit(1);
    return row?.epoch ?? null;
  }

  async increment(namespace: CacheNamespace, atLeast: number): Promise<number> {
    const [row] = await this.db
      .insert(cacheEpochs)
      .values({ namespace, epoch: atLeast })
      .onConflictDoUpdate({
        target: cacheEpochs.namespace,
        set: { epoch: sql`greatest(${cacheEpochs.epoch} + 1, ${atLeast})`, updatedAt: sql`now()` },
      })
      .returning({ epoch: cacheEpochs.epoch });
    if (!row) throw new Error('A época do cache não foi gravada.');
    return row.epoch;
  }
}
