import { Agent as MastraAgent } from '@mastra/core/agent';
import { DEFAULT_AGENT_MODEL } from '../../domain/agent.js';
import { ToolExecutionError } from '../../domain/errors.js';
import type { ModelClient, ModelReply, ModelRequest } from '../../application/ports/model-client.js';

export const MODEL_TOOL_MAX_OUTPUT_TOKENS = 2048;
const DEFAULT_SYSTEM = 'Responda de forma objetiva, em português do Brasil.';

type GenerateParams = {
  apiKey: string;
  model: string;
  system: string;
  prompt: string;
  maxOutputTokens: number;
  signal: AbortSignal;
};

/** Chamada ao modelo; separada para os testes trocarem por uma falsa (nenhum teste chama a OpenAI). */
export type GenerateText = (params: GenerateParams) => Promise<string>;

const generateWithMastra: GenerateText = async ({ apiKey, model, system, prompt, maxOutputTokens, signal }) => {
  const agent = new MastraAgent({
    id: 'ask-openai-tool',
    name: 'ask-openai-tool',
    instructions: system,
    model: { providerId: 'openai', modelId: model, apiKey },
  });
  const result = await agent.generate(prompt, { modelSettings: { maxOutputTokens }, abortSignal: signal });
  return result.text;
};

/**
 * Adapter da tool `ask_openai`: usa o Mastra com a mesma `OPENAI_API_KEY` dos runs (só no servidor) e o modelo de
 * `OPENAI_TOOL_MODEL` (padrão: o modelo padrão dos agentes). Sem retry automático (spec 0007).
 */
export class OpenAiModelClient implements ModelClient {
  constructor(
    private readonly env: Readonly<Record<string, string | undefined>> = process.env,
    private readonly generate: GenerateText = generateWithMastra,
  ) {}

  async ask({ prompt, system, signal }: ModelRequest): Promise<ModelReply> {
    const apiKey = this.env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      throw new ToolExecutionError('Chave da OpenAI não configurada no servidor (OPENAI_API_KEY).');
    }
    const model = this.env.OPENAI_TOOL_MODEL?.trim() || DEFAULT_AGENT_MODEL;

    let text: string;
    try {
      text = await this.generate({
        apiKey,
        model,
        system: system ?? DEFAULT_SYSTEM,
        prompt,
        maxOutputTokens: MODEL_TOOL_MAX_OUTPUT_TOKENS,
        signal,
      });
    } catch {
      // O erro do provedor pode trazer a chave ou o corpo da resposta: nada disso volta ao modelo.
      throw new ToolExecutionError(signal.aborted ? 'A OpenAI não respondeu a tempo.' : 'Não foi possível consultar a OpenAI.');
    }

    const trimmed = text.trim();
    if (trimmed === '') throw new ToolExecutionError('A OpenAI devolveu uma resposta sem texto.');
    return { text: trimmed, model };
  }
}
