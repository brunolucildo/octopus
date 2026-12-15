import { describe, expect, it, vi } from 'vitest';
import { RedisCacheLayer, type RedisClientLike } from './redis-cache.layer.js';

function fakeClient() {
  const store = new Map<string, { value: string; ttl: number }>();
  const client: RedisClientLike = {
    get: vi.fn(async (key: string) => store.get(key)?.value ?? null),
    set: vi.fn(async (key: string, value: string, _mode: 'EX', seconds: number) => {
      store.set(key, { value, ttl: seconds });
      return 'OK';
    }),
  };
  return { client, store };
}

describe('RedisCacheLayer', () => {
  it('grava só o valor em JSON, com TTL, sob a chave cache:<namespace>:<hash>', async () => {
    const { client, store } = fakeClient();
    const layer = new RedisCacheLayer(client);

    await layer.set('llm', 'abc123', { text: 'resposta' }, 3600);

    expect(store.get('cache:llm:abc123')).toEqual({ value: '{"text":"resposta"}', ttl: 3600 });
    expect(await layer.get('llm', 'abc123')).toEqual({ value: { text: 'resposta' }, remainingSeconds: null });
  });

  it('chave ausente é miss e namespaces diferentes não colidem', async () => {
    const { client } = fakeClient();
    const layer = new RedisCacheLayer(client);
    await layer.set('llm', 'k', { a: 1 }, 10);
    expect(await layer.get('knowledge', 'k')).toBeNull();
  });

  it('valor corrompido no Redis conta como miss', async () => {
    const { client, store } = fakeClient();
    store.set('cache:llm:k', { value: '{quebrado', ttl: 10 });
    expect(await new RedisCacheLayer(client).get('llm', 'k')).toBeNull();
  });

  it('propaga o erro do cliente (o guard do cache decide a degradação)', async () => {
    const client: RedisClientLike = {
      get: vi.fn().mockRejectedValue(new Error('Stream isn\'t writeable')),
      set: vi.fn(),
    };
    await expect(new RedisCacheLayer(client).get('llm', 'k')).rejects.toThrow();
  });
});
