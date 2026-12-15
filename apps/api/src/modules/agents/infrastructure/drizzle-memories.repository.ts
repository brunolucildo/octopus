import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, desc, eq } from 'drizzle-orm';
import type { Database } from '../../../db/database.js';
import { agentMemories, type AgentMemoryRow } from '../../../db/schema.js';
import type { MemoriesRepository } from '../application/ports/memories.repository.js';
import type { Memory, MemoryWrite } from '../domain/memory.js';

function toMemory(row: AgentMemoryRow): Memory {
  return {
    id: row.id,
    agentId: row.agentId,
    key: row.key,
    content: row.content,
    sourceRunId: row.sourceRunId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class DrizzleMemoriesRepository implements MemoriesRepository {
  constructor(
    @InjectDrizzle()
    private readonly db: Database,
  ) {}

  async findByAgent(agentId: string, limit: number): Promise<Memory[]> {
    const rows = await this.db
      .select()
      .from(agentMemories)
      .where(eq(agentMemories.agentId, agentId))
      .orderBy(desc(agentMemories.updatedAt), desc(agentMemories.id))
      .limit(limit);
    return rows.map(toMemory);
  }

  async findByKey(agentId: string, key: string): Promise<Memory | null> {
    const [row] = await this.db
      .select()
      .from(agentMemories)
      .where(and(eq(agentMemories.agentId, agentId), eq(agentMemories.key, key)))
      .limit(1);
    return row ? toMemory(row) : null;
  }

  async count(agentId: string): Promise<number> {
    const [row] = await this.db.select({ total: count() }).from(agentMemories).where(eq(agentMemories.agentId, agentId));
    return row?.total ?? 0;
  }

  async upsert(write: MemoryWrite): Promise<Memory> {
    // Upsert atômico em (agent_id, key): a última escrita vence e `created_at` fica o da primeira.
    const [row] = await this.db
      .insert(agentMemories)
      .values(write)
      .onConflictDoUpdate({
        target: [agentMemories.agentId, agentMemories.key],
        set: { content: write.content, sourceRunId: write.sourceRunId, updatedAt: new Date() },
      })
      .returning();
    return toMemory(row);
  }

  async deleteByKey(agentId: string, key: string): Promise<boolean> {
    const rows = await this.db
      .delete(agentMemories)
      .where(and(eq(agentMemories.agentId, agentId), eq(agentMemories.key, key)))
      .returning({ id: agentMemories.id });
    return rows.length > 0;
  }

  async deleteById(agentId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(agentMemories)
      .where(and(eq(agentMemories.agentId, agentId), eq(agentMemories.id, id)))
      .returning({ id: agentMemories.id });
    return rows.length > 0;
  }

  async deleteAll(agentId: string): Promise<void> {
    await this.db.delete(agentMemories).where(eq(agentMemories.agentId, agentId));
  }
}
