import { vi } from 'vitest';
import { EmbeddingsFailedError, EmbeddingsNotConfiguredError } from '../domain/errors.js';
import { EMBEDDING_BATCH_SIZE, EMBEDDING_TIMEOUT_MS, OpenAiEmbeddingProvider } from './openai-embedding.provider.js';
import { loadRagConfig } from './rag-config.js';

const config = { ...loadRagConfig({}), dimension: 3 };
const SECRET = 'sk-proj-segredo-de-teste-1234567890';

function ok(inputs: number) {
  const data = Array.from({ length: inputs }, (_, index) => ({ index, embedding: [index, 1, 2] })).reverse();
  return new Response(JSON.stringify({ data }), { status: 200 });
}

function provider(fetchFn: typeof fetch, env: Record<string, string | undefined> = { OPENAI_API_KEY: SECRET }) {
  return new OpenAiEmbeddingProvider(config, env, fetchFn);
}

describe('OpenAiEmbeddingProvider', () => {
  it('sem OPENAI_API_KEY lança erro de configuração, sem chamar a rede', async () => {
    const fetchFn = vi.fn();
    await expect(provider(fetchFn, {}).embed(['a'])).rejects.toThrow(EmbeddingsNotConfiguredError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('envia modelo, entrada e chave, e devolve os vetores na ordem do índice', async () => {
    const fetchFn = vi.fn(async () => ok(2));
    const vectors = await provider(fetchFn as unknown as typeof fetch).embed(['um', 'dois']);

    expect(vectors).toEqual([
      [0, 1, 2],
      [1, 1, 2],
    ]);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/embeddings');
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${SECRET}`);
    expect(JSON.parse(init.body as string)).toMatchObject({ model: 'text-embedding-3-small', input: ['um', 'dois'] });
  });

  it('divide em lotes de EMBEDDING_BATCH_SIZE', async () => {
    const sizes: number[] = [];
    const fetchFn = vi.fn(async (_url: string, init: RequestInit) => {
      const { input } = JSON.parse(init.body as string) as { input: string[] };
      sizes.push(input.length);
      return ok(input.length);
    });
    const texts = Array.from({ length: EMBEDDING_BATCH_SIZE * 2 + 5 }, (_, i) => `t${i}`);
    const vectors = await provider(fetchFn as unknown as typeof fetch).embed(texts);

    expect(sizes).toEqual([EMBEDDING_BATCH_SIZE, EMBEDDING_BATCH_SIZE, 5]);
    expect(vectors).toHaveLength(texts.length);
  });

  it('falha de rede, status de erro, resposta inválida ou dimensão errada viram EmbeddingsFailedError sem vazar a chave', async () => {
    const cases: Array<() => Promise<Response>> = [
      async () => {
        throw new Error(`falha com ${SECRET}`);
      },
      async () => new Response(`{"error":"${SECRET}"}`, { status: 401 }),
      async () => new Response('não é json', { status: 200 }),
      async () => new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 2] }] }), { status: 200 }),
      async () => ok(0),
    ];
    for (const respond of cases) {
      const error = await provider(vi.fn(respond) as unknown as typeof fetch)
        .embed(['a'])
        .catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(EmbeddingsFailedError);
      expect((error as Error).message).not.toContain(SECRET);
    }
  });

  it('o provedor que não responde dentro do tempo limite vira EmbeddingsFailedError', async () => {
    const fetchFn = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const slow = new OpenAiEmbeddingProvider(config, { OPENAI_API_KEY: SECRET }, fetchFn as unknown as typeof fetch, 20);
    await expect(slow.embed(['a'])).rejects.toThrow(EmbeddingsFailedError);
  });

  it('o tempo limite por lote é de 30 s', () => {
    expect(EMBEDDING_TIMEOUT_MS).toBe(30_000);
  });
});
