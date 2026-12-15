import { Inject, Injectable, Logger } from '@nestjs/common';
import type { SearchHit } from '../../domain/source.js';
import { EMBEDDING_PROVIDER, type EmbeddingProvider } from '../ports/embedding-provider.js';
import { VECTOR_STORE, type VectorStore } from '../ports/vector-store.js';

export type SearchKnowledgeInput = { query: string; topK: number; origin: 'api' | 'tool'; signal?: AbortSignal };

/** Busca semântica; usada pelo endpoint do operador e pela tool `search_knowledge`. */
@Injectable()
export class SearchKnowledgeUseCase {
  private readonly logger = new Logger(SearchKnowledgeUseCase.name);

  constructor(
    @Inject(EMBEDDING_PROVIDER) private readonly embeddings: EmbeddingProvider,
    @Inject(VECTOR_STORE) private readonly store: VectorStore,
  ) {}

  async execute({ query, topK, origin, signal }: SearchKnowledgeInput): Promise<SearchHit[]> {
    const started = Date.now();
    const [vector] = await this.embeddings.embed([query], signal);
    const hits = vector === undefined ? [] : await this.store.query(vector, topK);
    const ordered = [...hits].sort((a, b) => b.score - a.score).slice(0, topK);
    // Nunca a pergunta nem os trechos: só a origem, a contagem e a duração.
    this.logger.log({ event: 'rag.search.executed', origin, results: ordered.length, durationMs: Date.now() - started });
    return ordered;
  }
}
