import { z } from 'zod';
import type {
  PersonalVectorHit,
  PersonalVectorRecord,
  PersonalVectorStore,
  VectorKind,
} from '../application/ports/personal-vector-store.js';
import { PAI_VECTOR_NAMESPACE } from '../domain/limits.js';
import { VectorStoreFailedError } from '../../rag/domain/errors.js';
import { PineconeVectorStore } from '../../rag/infrastructure/pinecone-vector-store.js';
import type { RagConfig } from '../../rag/infrastructure/rag-config.js';

const UPSERT_BATCH = 100;
const DELETE_BATCH = 1_000;

const metadataSchema = z.object({
  userId: z.string(),
  kind: z.enum(['chunk', 'memory']),
  refId: z.string(),
  text: z.string(),
  source: z.string(),
});
const queryResponseSchema = z.object({
  matches: z.array(z.object({ id: z.string(), score: z.number(), metadata: z.unknown().optional() })).default([]),
});
const statsSchema = z.object({
  namespaces: z.record(z.string(), z.object({ vectorCount: z.number().optional() })).default({}),
});

/**
 * Plano de dados do Pinecone reaproveitado do RAG (índice, host e erros), mas num namespace próprio e com filtro
 * por `userId` em toda consulta (spec 0022, R11). O port `VectorStore` do RAG não é tocado.
 */
class PineconeDataPlane extends PineconeVectorStore {
  call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    return this.data(method, path, body);
  }
}

export class PineconePersonalVectorStore implements PersonalVectorStore {
  constructor(private readonly plane: Pick<PineconeDataPlane, 'call'>) {}

  /** Instância própria do plano de dados (host e índice resolvidos de forma idempotente, sem tocar o singleton do RAG). */
  static create(config: RagConfig): PineconePersonalVectorStore {
    return new PineconePersonalVectorStore(new PineconeDataPlane(config));
  }

  async upsert(records: readonly PersonalVectorRecord[]): Promise<void> {
    for (let start = 0; start < records.length; start += UPSERT_BATCH) {
      const vectors = records.slice(start, start + UPSERT_BATCH).map(({ id, values, metadata }) => ({ id, values, metadata }));
      await this.plane.call('POST', '/vectors/upsert', { vectors, namespace: PAI_VECTOR_NAMESPACE });
    }
  }

  async query(
    vector: readonly number[],
    topK: number,
    filter: { userId: string; kind?: VectorKind },
  ): Promise<PersonalVectorHit[]> {
    const conditions: Record<string, unknown>[] = [{ userId: { $eq: filter.userId } }];
    if (filter.kind !== undefined) conditions.push({ kind: { $eq: filter.kind } });
    const response = queryResponseSchema.safeParse(
      await this.plane.call('POST', '/query', {
        vector,
        topK,
        namespace: PAI_VECTOR_NAMESPACE,
        filter: { $and: conditions },
        includeMetadata: true,
        includeValues: false,
      }),
    );
    if (!response.success) throw new VectorStoreFailedError();
    const hits: PersonalVectorHit[] = [];
    for (const match of response.data.matches) {
      const metadata = metadataSchema.safeParse(match.metadata);
      // Defesa em profundidade: mesmo com o filtro do servidor, descarta vetor de outro usuário.
      if (!metadata.success || metadata.data.userId !== filter.userId) continue;
      hits.push({
        id: match.id,
        refId: metadata.data.refId,
        kind: metadata.data.kind,
        score: match.score,
        text: metadata.data.text,
        source: metadata.data.source,
      });
    }
    return hits;
  }

  async delete(ids: readonly string[]): Promise<void> {
    for (let start = 0; start < ids.length; start += DELETE_BATCH) {
      await this.plane.call('POST', '/vectors/delete', { ids: ids.slice(start, start + DELETE_BATCH), namespace: PAI_VECTOR_NAMESPACE });
    }
  }

  async count(): Promise<number> {
    const stats = statsSchema.safeParse(await this.plane.call('POST', '/describe_index_stats', {}));
    if (!stats.success) throw new VectorStoreFailedError();
    return stats.data.namespaces[PAI_VECTOR_NAMESPACE]?.vectorCount ?? 0;
  }
}
