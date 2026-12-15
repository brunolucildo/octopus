import type { MemoriesRepository } from './../../src/modules/agents/application/ports/memories.repository.js';
import type { Memory, MemoryWrite } from './../../src/modules/agents/domain/memory.js';

/** Repositório de memórias em RAM para testes; o relógio avança 1 s a cada escrita para a ordem ser determinística. */
export class InMemoryMemoriesRepository implements MemoriesRepository {
  items: Memory[] = [];
  /** Quando definido, toda leitura falha com este erro (simula banco indisponível). */
  failReadsWith: Error | null = null;
  private seq = 0;
  private clock = Date.UTC(2026, 11, 14, 12, 0, 0);

  private tick(): Date {
    this.clock += 1_000;
    return new Date(this.clock);
  }

  async findByAgent(agentId: string, limit: number): Promise<Memory[]> {
    if (this.failReadsWith) throw this.failReadsWith;
    return this.items
      .filter((memory) => memory.agentId === agentId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, limit);
  }

  async findByKey(agentId: string, key: string): Promise<Memory | null> {
    return this.items.find((memory) => memory.agentId === agentId && memory.key === key) ?? null;
  }

  async count(agentId: string): Promise<number> {
    return this.items.filter((memory) => memory.agentId === agentId).length;
  }

  async upsert(write: MemoryWrite): Promise<Memory> {
    const now = this.tick();
    const existing = this.items.find((memory) => memory.agentId === write.agentId && memory.key === write.key);
    if (existing) {
      existing.content = write.content;
      existing.sourceRunId = write.sourceRunId;
      existing.updatedAt = now;
      return existing;
    }
    this.seq += 1;
    const created: Memory = {
      id: `00000000-0000-4000-9000-${String(this.seq).padStart(12, '0')}`,
      ...write,
      createdAt: now,
      updatedAt: now,
    };
    this.items.push(created);
    return created;
  }

  async deleteByKey(agentId: string, key: string): Promise<boolean> {
    const before = this.items.length;
    this.items = this.items.filter((memory) => !(memory.agentId === agentId && memory.key === key));
    return this.items.length < before;
  }

  async deleteById(agentId: string, id: string): Promise<boolean> {
    const before = this.items.length;
    this.items = this.items.filter((memory) => !(memory.agentId === agentId && memory.id === id));
    return this.items.length < before;
  }

  async deleteAll(agentId: string): Promise<void> {
    this.items = this.items.filter((memory) => memory.agentId !== agentId);
  }
}
