import { Injectable } from '@nestjs/common';
import { SearchKnowledgeUseCase } from '../../rag/application/use-cases/search-knowledge.use-case.js';
import type { KnowledgeHit, KnowledgeSearch } from '../application/ports/knowledge-search.js';

/** Liga o port de busca dos agentes ao caso de uso do módulo `rag`. */
@Injectable()
export class RagKnowledgeSearch implements KnowledgeSearch {
  constructor(private readonly searchKnowledge: SearchKnowledgeUseCase) {}

  async search(query: string, topK: number, signal: AbortSignal): Promise<KnowledgeHit[]> {
    const hits = await this.searchKnowledge.execute({ query, topK, origin: 'tool', signal });
    return hits.map(({ sourceName, text, score }) => ({ sourceName, text, score }));
  }
}
