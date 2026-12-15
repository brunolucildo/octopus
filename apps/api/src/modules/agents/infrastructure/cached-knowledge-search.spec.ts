import { describe, expect, it, vi } from 'vitest';
import { InMemoryCacheLayer, InMemoryEpochStore } from '../../../../test/support/in-memory-cache-layer.js';
import { createTwoLayerCache } from '../../cache/application/two-layer-cache.service.js';
import { loadCacheConfig } from '../../cache/domain/cache-config.js';
import type { KnowledgeHit, KnowledgeSearch } from '../application/ports/knowledge-search.js';
import { CachedKnowledgeSearch } from './cached-knowledge-search.js';

const HITS: KnowledgeHit[] = [{ sourceName: 'Garantia', text: 'Doze meses.', score: 0.9 }];
const signal = new AbortController().signal;

function setup(scope = { embeddingModel: 'text-embedding-3-small', indexName: 'multi-agents-rag' }) {
  const now = () => 1_000_000;
  const l1 = new InMemoryCacheLayer(now, false);
  const l2 = new InMemoryCacheLayer(now, true, true);
  const logger = { log: () => undefined, warn: () => undefined };
  const cache = createTwoLayerCache({ config: loadCacheConfig({}), l1, l2, epochStore: new InMemoryEpochStore(), logger, now });
  const origin = { search: vi.fn(async (): Promise<KnowledgeHit[]> => HITS) } satisfies KnowledgeSearch;
  return { search: new CachedKnowledgeSearch(origin, cache, scope), origin, cache, l1, l2 };
}

describe('CachedKnowledgeSearch', () => {
  it('a mesma pergunta não volta ao embedding nem ao Pinecone', async () => {
    const { search, origin } = setup();
    expect(await search.search('prazo de garantia', 3, signal)).toEqual(HITS);
    expect(await search.search('prazo de garantia', 3, signal)).toEqual(HITS);
    expect(origin.search).toHaveBeenCalledTimes(1);
  });

  it('espaços sobrando e quebras de linha não mudam a chave, mas maiúsculas e topK sim', async () => {
    const { search, origin } = setup();
    await search.search('prazo de garantia', 3, signal);
    await search.search('  prazo   de\ngarantia ', 3, signal);
    expect(origin.search).toHaveBeenCalledTimes(1);

    await search.search('Prazo de garantia', 3, signal);
    await search.search('prazo de garantia', 4, signal);
    expect(origin.search).toHaveBeenCalledTimes(3);
  });

  it('lista vazia também é cacheada (base sem resultado)', async () => {
    const { search, origin } = setup();
    origin.search.mockResolvedValue([]);
    expect(await search.search('nada', 3, signal)).toEqual([]);
    await search.search('nada', 3, signal);
    expect(origin.search).toHaveBeenCalledTimes(1);
  });

  it('modelo de embedding ou índice diferentes não compartilham entradas', async () => {
    const a = setup();
    await a.search.search('garantia', 3, signal);
    const other = new CachedKnowledgeSearch(a.origin, a.cache, { embeddingModel: 'text-embedding-3-large', indexName: 'multi-agents-rag' });
    const otherIndex = new CachedKnowledgeSearch(a.origin, a.cache, { embeddingModel: 'text-embedding-3-small', indexName: 'outro' });
    await other.search('garantia', 3, signal);
    await otherIndex.search('garantia', 3, signal);
    expect(a.origin.search).toHaveBeenCalledTimes(3);
  });

  it('invalidar o namespace knowledge faz a pergunta voltar ao Pinecone', async () => {
    const { search, origin, cache } = setup();
    await search.search('garantia', 3, signal);
    await cache.invalidate('knowledge');
    await search.search('garantia', 3, signal);
    expect(origin.search).toHaveBeenCalledTimes(2);
  });

  it('falha da busca segue para o agente e não é guardada', async () => {
    const { search, origin, l1, l2 } = setup();
    origin.search.mockRejectedValueOnce(new Error('pinecone fora'));
    await expect(search.search('garantia', 3, signal)).rejects.toThrow('pinecone fora');
    expect(l1.entries.size + l2.entries.size).toBe(0);
    expect(await search.search('garantia', 3, signal)).toEqual(HITS);
  });

  it('não guarda a pergunta: só os trechos, sob chave em hash', async () => {
    const { search, l1, l2 } = setup();
    await search.search('PERGUNTA-SIGILOSA', 3, signal);
    const dump = JSON.stringify([...l1.entries, ...l2.entries]);
    expect(dump).not.toContain('PERGUNTA-SIGILOSA');
    expect(dump).toContain('Doze meses.');
  });

  it('valor guardado fora do formato é miss', async () => {
    const { search, origin, l1, l2 } = setup();
    await search.search('garantia', 3, signal);
    for (const entry of [...l1.entries.values(), ...l2.entries.values()]) entry.value = JSON.stringify([{ foo: 1 }]);
    await search.search('garantia', 3, signal);
    expect(origin.search).toHaveBeenCalledTimes(2);
  });
});
