import { Logger } from '@nestjs/common';
import { z } from 'zod';
import type { AgentTool, AgentToolContext } from '../../application/ports/agent-tool.js';
import { ToolExecutionError } from '../../domain/errors.js';
import { MAX_RUN_NOTES } from '../../domain/memory.js';
import { redactSecrets } from '../../domain/run-failure.js';
import { memoryKeySchema, noteContentSchema } from './memory-schemas.js';

const inputSchema = z.strictObject({ key: memoryKeySchema, content: noteContentSchema });

export type NoteInput = z.infer<typeof inputSchema>;

export type NoteOutput = { key: string; status: 'created' | 'updated' };

/** Anota algo no bloco de notas do run atual (memória de curto prazo); some quando o run termina (spec 0010). */
export class NoteTool implements AgentTool<NoteInput> {
  readonly id = 'note';
  readonly description =
    'Anota um achado intermediário no bloco de notas desta execução; as notas voltam ao seu contexto nas próximas ' +
    'iterações e somem quando a execução termina (para guardar algo de forma permanente, use remember). ' +
    `Repetir a chave sobrescreve a nota; cada execução aceita no máximo ${MAX_RUN_NOTES} notas.`;
  readonly inputSchema = inputSchema;

  private readonly logger = new Logger(NoteTool.name);

  async execute({ key, content }: NoteInput, { agentId, runId, notes }: AgentToolContext): Promise<NoteOutput> {
    const status = notes.upsert(key, redactSecrets(content));
    if (status === 'limit_reached') {
      throw new ToolExecutionError(
        `Limite de ${MAX_RUN_NOTES} notas por execução atingido; sobrescreva uma chave existente.`,
      );
    }

    this.logger.log({ event: 'agent.memory.written', runId, agentId, kind: 'soft', op: status });
    return { key, status };
  }
}
