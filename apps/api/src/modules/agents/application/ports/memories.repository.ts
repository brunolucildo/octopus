import type { Memory, MemoryWrite } from '../../domain/memory.js';

export interface MemoriesRepository {
  /** Da mais recentemente atualizada para a mais antiga. */
  findByAgent(agentId: string, limit: number): Promise<Memory[]>;
  findByKey(agentId: string, key: string): Promise<Memory | null>;
  count(agentId: string): Promise<number>;
  /** Cria ou atualiza a memória `(agentId, key)`; a última escrita vence. */
  upsert(write: MemoryWrite): Promise<Memory>;
  /** `true` se removeu. */
  deleteByKey(agentId: string, key: string): Promise<boolean>;
  /** `true` se removeu; `false` se não existe ou é de outro agente. */
  deleteById(agentId: string, id: string): Promise<boolean>;
  deleteAll(agentId: string): Promise<void>;
}

export const MEMORIES_REPOSITORY = Symbol('MEMORIES_REPOSITORY');
