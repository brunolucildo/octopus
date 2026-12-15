import { z } from 'zod';
import { ToolExecutionError } from '../../domain/errors.js';
import type { AgentTool } from '../../application/ports/agent-tool.js';
import type { ModelClient, ModelReply } from '../../application/ports/model-client.js';

export const MODEL_PROMPT_MAX_LENGTH = 10_000;
export const MODEL_TOOL_TIMEOUT_MS = 45_000;

const inputSchema = z.strictObject({
  prompt: z
    .string({ error: 'O prompt deve ser um texto.' })
    .trim()
    .min(1, 'O prompt é obrigatório.')
    .max(MODEL_PROMPT_MAX_LENGTH, `O prompt deve ter no máximo ${MODEL_PROMPT_MAX_LENGTH} caracteres.`),
  system: z
    .string({ error: 'A instrução de sistema deve ser um texto.' })
    .trim()
    .min(1, 'A instrução de sistema não pode ser vazia.')
    .max(MODEL_PROMPT_MAX_LENGTH, `A instrução de sistema deve ter no máximo ${MODEL_PROMPT_MAX_LENGTH} caracteres.`)
    .optional(),
});

export type AskOpenAiInput = z.infer<typeof inputSchema>;

/** Consulta um modelo da OpenAI e devolve o texto. O modelo e a chave são definidos no servidor. */
export class AskOpenAiTool implements AgentTool<AskOpenAiInput> {
  readonly id = 'ask_openai';
  readonly description =
    'Envia um prompt a um modelo da OpenAI e devolve o texto da resposta. ' +
    'Use para pedir uma segunda opinião, resumir ou redigir um trecho; o modelo consultado não vê o resto da conversa.';
  readonly inputSchema = inputSchema;

  constructor(private readonly client: ModelClient) {}

  async execute({ prompt, system }: AskOpenAiInput, { signal }: { signal: AbortSignal }): Promise<ModelReply> {
    try {
      return await this.client.ask({
        prompt,
        ...(system === undefined ? {} : { system }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(MODEL_TOOL_TIMEOUT_MS)]),
      });
    } catch (error) {
      // Mensagens de ToolExecutionError já são seguras; qualquer outra coisa pode ter detalhe técnico ou chave.
      if (error instanceof ToolExecutionError) throw error;
      throw new ToolExecutionError('Não foi possível consultar a OpenAI.');
    }
  }
}
