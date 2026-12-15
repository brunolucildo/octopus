import { Logger } from '@nestjs/common';
import { z } from 'zod';
import type { AgentTool, AgentToolContext } from '../../application/ports/agent-tool.js';
import type { MemoriesRepository } from '../../application/ports/memories.repository.js';
import { ToolExecutionError } from '../../domain/errors.js';
import { MAX_MEMORIES_PER_AGENT } from '../../domain/memory.js';
import { redactSecrets } from '../../domain/run-failure.js';
import { memoryContentSchema, memoryKeySchema } from './memory-schemas.js';

const inputSchema = z.strictObject({ key: memoryKeySchema, content: memoryContentSchema });

export type RememberInput = z.infer<typeof inputSchema>;

export type RememberOutput = { key: string; status: 'created' | 'updated' };

/** Grava (ou atualiza) um fato na memória persistida do agente dono do run (spec 0010). */
export class RememberTool implements AgentTool<RememberInput> {
  readonly id = 'remember';
  readonly description =
    'Guarda um fato curto na sua memória de longo prazo, que volta ao seu contexto em execuções futuras. ' +
    'Use uma chave curta e estável (ex.: "idioma", "preferencia-formato"); repetir a chave atualiza o fato. ' +
    `Cada agente guarda no máximo ${MAX_MEMORIES_PER_AGENT} fatos; use forget para liberar espaço. ` +
    'Nunca guarde senhas, chaves ou tokens.';
  readonly inputSchema = inputSchema;

  private readonly logger = new Logger(RememberTool.name);

  constructor(private readonly memories: MemoriesRepository) {}

  async execute({ key, content }: RememberInput, { agentId, runId }: AgentToolContext): Promise<RememberOutput> {
    const existing = await this.memories.findByKey(agentId, key);
    if (!existing && (await this.memories.count(agentId)) >= MAX_MEMORIES_PER_AGENT) {
      throw new ToolExecutionError(
        `Limite de ${MAX_MEMORIES_PER_AGENT} memórias atingido; use a tool forget para liberar espaço antes de guardar uma chave nova.`,
      );
    }

    await this.memories.upsert({ agentId, key, content: redactSecrets(content), sourceRunId: runId });

    const status = existing ? 'updated' : 'created';
    // Só ids e contagens: nunca a chave nem o conteúdo da memória.
    this.logger.log({ event: 'agent.memory.written', runId, agentId, kind: 'hard', op: status });
    return { key, status };
  }
}
