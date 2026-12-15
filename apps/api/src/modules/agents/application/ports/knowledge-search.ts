export type KnowledgeHit = { sourceName: string; text: string; score: number };

/** Busca na base de conhecimento (módulo `rag`), vista pelo módulo de agentes só por este port. */
export interface KnowledgeSearch {
  /** Do mais para o menos relevante, no máximo `topK`. Lança erro se a base estiver indisponível. */
  search(query: string, topK: number, signal: AbortSignal): Promise<KnowledgeHit[]>;
}

export const KNOWLEDGE_SEARCH = Symbol('KNOWLEDGE_SEARCH');
/** Busca real (embedding + Pinecone), sem cache: `CachedKnowledgeSearch` a envolve e responde por `KNOWLEDGE_SEARCH`. */
export const KNOWLEDGE_SEARCH_ORIGIN = Symbol('KNOWLEDGE_SEARCH_ORIGIN');
