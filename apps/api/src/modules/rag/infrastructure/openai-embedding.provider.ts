import { z } from 'zod';
import type { EmbeddingProvider } from '../application/ports/embedding-provider.js';
import { EmbeddingsFailedError, EmbeddingsNotConfiguredError } from '../domain/errors.js';
import type { RagConfig } from './rag-config.js';

const EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings';
export const EMBEDDING_TIMEOUT_MS = 30_000;
export const EMBEDDING_BATCH_SIZE = 64;

const responseSchema = z.object({
  data: z.array(z.object({ index: z.number().int(), embedding: z.array(z.number()) })),
});

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Embeddings pela API da OpenAI (`POST /v1/embeddings`) com a `OPENAI_API_KEY` do servidor, em lotes, com
 * timeout por lote e sem retry. Corpo e erro do provedor nunca entram em mensagem, log ou resposta.
 */
export class OpenAiEmbeddingProvider implements EmbeddingProvider {
  constructor(
    private readonly config: RagConfig,
    private readonly env: Env = process.env,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly timeoutMs: number = EMBEDDING_TIMEOUT_MS,
  ) {}

  async embed(texts: readonly string[], signal?: AbortSignal): Promise<number[][]> {
    const apiKey = this.env.OPENAI_API_KEY?.trim();
    if (!apiKey) throw new EmbeddingsNotConfiguredError();

    const vectors: number[][] = [];
    for (let start = 0; start < texts.length; start += EMBEDDING_BATCH_SIZE) {
      const batch = texts.slice(start, start + EMBEDDING_BATCH_SIZE);
      vectors.push(...(await this.embedBatch(batch, apiKey, signal)));
    }
    return vectors;
  }

  private async embedBatch(batch: readonly string[], apiKey: string, signal?: AbortSignal): Promise<number[][]> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchFn(EMBEDDINGS_URL, {
        method: 'POST',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: this.config.embeddingModel, input: batch, encoding_format: 'float' }),
      });
    } catch {
      throw new EmbeddingsFailedError();
    }
    if (!response.ok) throw new EmbeddingsFailedError();

    let parsed: z.infer<typeof responseSchema>;
    try {
      parsed = responseSchema.parse(await response.json());
    } catch {
      throw new EmbeddingsFailedError();
    }

    const ordered = [...parsed.data].sort((a, b) => a.index - b.index).map((item) => item.embedding);
    const expected = this.config.dimension;
    const valid =
      ordered.length === batch.length && ordered.every((vector) => expected === undefined || vector.length === expected);
    if (!valid) throw new EmbeddingsFailedError();
    return ordered;
  }
}
