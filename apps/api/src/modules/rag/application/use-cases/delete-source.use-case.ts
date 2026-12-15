import { Inject, Injectable, Logger } from '@nestjs/common';
import { CACHE_INVALIDATOR, type CacheInvalidator } from '../../../cache/application/ports/two-layer-cache.js';
import { SourceNotFoundError } from '../../domain/errors.js';
import { VECTOR_STORE, type VectorStore } from '../ports/vector-store.js';

@Injectable()
export class DeleteSourceUseCase {
  private readonly logger = new Logger(DeleteSourceUseCase.name);

  constructor(
    @Inject(VECTOR_STORE) private readonly store: VectorStore,
    @Inject(CACHE_INVALIDATOR) private readonly cache: CacheInvalidator,
  ) {}

  async execute(sourceId: string): Promise<void> {
    let removed: number;
    try {
      removed = await this.store.deleteSource(sourceId);
    } finally {
      // Depois da remoção (mesmo parcial): a busca em cache não pode devolver trechos de fonte apagada.
      await this.cache.invalidate('knowledge');
    }
    if (removed === 0) throw new SourceNotFoundError(sourceId);
    this.logger.log({ event: 'rag.source.removed', sourceId });
  }
}
