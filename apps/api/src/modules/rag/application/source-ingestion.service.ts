import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { CACHE_INVALIDATOR, type CacheInvalidator } from '../../cache/application/ports/two-layer-cache.js';
import { NoExtractableTextError } from '../domain/errors.js';
import { buildVectorRecords, type Source, type SourceType } from '../domain/source.js';
import { buildChunks } from '../domain/text.js';
import { EMBEDDING_PROVIDER, type EmbeddingProvider } from './ports/embedding-provider.js';
import { VECTOR_STORE, type VectorStore } from './ports/vector-store.js';

export type IngestInput = { name: string; type: SourceType; rawText: string };

/**
 * Normaliza, divide, gera os embeddings e grava a fonte no índice. Tudo-ou-nada: se a gravação falha, os
 * vetores já gravados da fonte são removidos (melhor esforço). Só ids, contagens e durações vão para o log.
 */
@Injectable()
export class SourceIngestionService {
  private readonly logger = new Logger(SourceIngestionService.name);

  constructor(
    @Inject(EMBEDDING_PROVIDER) private readonly embeddings: EmbeddingProvider,
    @Inject(VECTOR_STORE) private readonly store: VectorStore,
    @Inject(CACHE_INVALIDATOR) private readonly cache: CacheInvalidator,
  ) {}

  async ingest({ name, type, rawText }: IngestInput): Promise<Source> {
    const started = Date.now();
    const { text, chunks } = this.splitOrLog(rawText, type);
    if (chunks.length === 0) {
      this.logFailure('validate', type, new NoExtractableTextError(''));
      throw new NoExtractableTextError('O conteúdo não tem texto aproveitável.');
    }

    const sourceId = randomUUID();
    const createdAt = new Date();

    let vectors: number[][];
    try {
      vectors = await this.embeddings.embed(chunks.map((chunk) => chunk.text));
    } catch (error) {
      this.logFailure('embed', type, error);
      throw error;
    }

    const records = buildVectorRecords({
      sourceId,
      name,
      type,
      characters: text.length,
      createdAt,
      chunks,
      embeddings: vectors,
    });
    try {
      await this.store.upsert(records);
    } catch (error) {
      this.logFailure('store', type, error);
      await this.cleanup(sourceId);
      // A gravação pode ter escrito vetores antes de falhar: a base mudou, então o cache de busca também cai.
      await this.cache.invalidate('knowledge');
      throw error;
    }
    // Só depois de gravada: uma busca feita antes da gravação não pode sobreviver com o resultado antigo.
    await this.cache.invalidate('knowledge');

    this.logger.log({
      event: 'rag.source.ingested',
      sourceId,
      type,
      chunks: chunks.length,
      characters: text.length,
      durationMs: Date.now() - started,
    });
    return { id: sourceId, name, type, chunkCount: chunks.length, characters: text.length, createdAt };
  }

  private splitOrLog(rawText: string, type: SourceType) {
    try {
      return buildChunks(rawText);
    } catch (error) {
      this.logFailure('validate', type, error);
      throw error;
    }
  }

  private async cleanup(sourceId: string): Promise<void> {
    try {
      await this.store.deleteSource(sourceId);
    } catch {
      // Sobram vetores sem o `#0`: invisíveis na lista, removíveis por `DELETE /rag/sources/:sourceId`.
      this.logger.warn({ event: 'rag.source.cleanup_failed', sourceId });
    }
  }

  private logFailure(stage: 'validate' | 'extract' | 'embed' | 'store', type: SourceType, error: unknown): void {
    this.logger.warn({
      event: 'rag.source.failed',
      stage,
      type,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
  }
}
