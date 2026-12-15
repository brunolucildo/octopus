import { z } from 'zod';
import type { TwoLayerCache } from '../../cache/application/ports/two-layer-cache.js';
import { normalizeQuery } from '../../cache/domain/cache-key.js';
import type { KnowledgeCacheScope } from '../../rag/application/ports/knowledge-cache-scope.js';
import type { KnowledgeHit, KnowledgeSearch } from '../application/ports/knowledge-search.js';

const storedHitsSchema = z.array(z.object({ sourceName: z.string(), text: z.string(), score: z.number() }));

function readStoredHits(stored: unknown): KnowledgeHit[] | null {
  const parsed = storedHitsSchema.safeParse(stored);
  return parsed.success ? parsed.data.map(({ sourceName, text, score }) => ({ sourceName, text, score })) : null;
}

/**
 * Decorator da busca na base de conhecimento usada pela tool `search_knowledge` (spec 0012): a mesma pergunta
 * não volta a gerar embedding nem consultar o Pinecone. Falha da busca não é guardada. O endpoint
 * `POST /rag/search` do operador não passa por aqui. Fontes novas ou removidas invalidam o namespace.
 */
export class CachedKnowledgeSearch implements KnowledgeSearch {
  constructor(
    private readonly origin: KnowledgeSearch,
    private readonly cache: TwoLayerCache,
    private readonly scope: KnowledgeCacheScope,
  ) {}

  async search(query: string, topK: number, signal: AbortSignal): Promise<KnowledgeHit[]> {
    const result = await this.cache.getOrCompute<KnowledgeHit[]>({
      namespace: 'knowledge',
      input: {
        query: normalizeQuery(query),
        topK,
        embeddingModel: this.scope.embeddingModel,
        indexName: this.scope.indexName,
      },
      signal,
      validate: readStoredHits,
      compute: () => this.origin.search(query, topK, signal),
    });
    return result.value;
  }
}
