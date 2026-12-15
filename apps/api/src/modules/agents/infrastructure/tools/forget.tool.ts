import { Logger } from '@nestjs/common';
import { z } from 'zod';
import type { AgentTool, AgentToolContext } from '../../application/ports/agent-tool.js';
import type { MemoriesRepository } from '../../application/ports/memories.repository.js';
import { memoryKeySchema } from './memory-schemas.js';

const inputSchema = z.strictObject({ key: memoryKeySchema });

export type ForgetInput = z.infer<typeof inputSchema>;

export type ForgetOutput = { key: string; removed: boolean };

/** Remove um fato da memória persistida do agente dono do run (spec 0010). */
export class ForgetTool implements AgentTool<ForgetInput> {
  readonly id = 'forget';
  readonly description =
    'Remove um fato da sua memória de longo prazo pela chave. Use para corrigir um fato errado ou liberar espaço. ' +
    'Se a chave não existir, nada acontece.';
  readonly inputSchema = inputSchema;

  private readonly logger = new Logger(ForgetTool.name);

  constructor(private readonly memories: MemoriesRepository) {}

  async execute({ key }: ForgetInput, { agentId, runId }: AgentToolContext): Promise<ForgetOutput> {
    const removed = await this.memories.deleteByKey(agentId, key);
    if (removed) this.logger.log({ event: 'agent.memory.written', runId, agentId, kind: 'hard', op: 'removed' });
    return { key, removed };
  }
}
