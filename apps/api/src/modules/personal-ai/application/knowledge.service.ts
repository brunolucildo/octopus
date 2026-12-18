import { Inject, Injectable } from '@nestjs/common';
import { containsSecret } from '../../agents/domain/run-failure.js';
import { EMBEDDING_PROVIDER, type EmbeddingProvider } from '../../rag/application/ports/embedding-provider.js';
import { chunkText, normalizeText } from '../../rag/domain/text.js';
import { ItemNotFoundError } from '../domain/errors.js';
import { contentHash } from '../domain/hash.js';
import {
  PAI_CHUNK_OVERLAP,
  PAI_CHUNK_SIZE,
  PAI_KNOWLEDGE_TEXT_MAX_CHARS,
  PAI_RECALL_TOP_K_DEFAULT,
  PAI_RECALL_TOP_K_MAX,
} from '../domain/limits.js';
import type { PaiChunk } from '../domain/types.js';
import { PERSONAL_VECTOR_STORE, type PersonalVectorStore } from './ports/personal-vector-store.js';
import { CHUNKS_REPOSITORY, type ChunksRepository } from './ports/repositories.js';

export type RecallResult = { text: string; source: string; score: number };

const MAX_CHUNKS_PER_INDEX = 100;

/**
 * Conhecimento chunkeado do agente (spec 0022, R11/R14/R15). O texto dos trechos mora no Postgres (fonte de
 * verdade); o Pinecone guarda só o vetor e pode ser reconstruído por `reindex`. A busca resolve cada acerto no
 * Postgres do próprio usuário: vetor órfão ou de outro usuário nunca chega ao agente.
 */
@Injectable()
export class KnowledgeService {
  constructor(
    @Inject(CHUNKS_REPOSITORY) private readonly chunks: ChunksRepository,
    @Inject(EMBEDDING_PROVIDER) private readonly embeddings: EmbeddingProvider,
    @Inject(PERSONAL_VECTOR_STORE) private readonly vectors: PersonalVectorStore,
  ) {}

  /** Divide, deduplica e indexa. Devolve quantos trechos novos entraram e quantos foram pulados (segredo/duplicado). */
  async index(userId: string, source: string, rawText: string): Promise<{ added: number; skipped: number }> {
    const text = normalizeText(rawText).slice(0, PAI_KNOWLEDGE_TEXT_MAX_CHARS);
    const pieces = chunkText(text, PAI_CHUNK_SIZE, PAI_CHUNK_OVERLAP).slice(0, MAX_CHUNKS_PER_INDEX);
    const safe = pieces.filter((piece) => !containsSecret(piece.text));
    const items = safe.map((piece) => ({ content: piece.text, contentHash: contentHash(piece.text) }));
    // A linha entra no Postgres antes do vetor: se o Pinecone falhar, `reindex` recupera.
    const inserted = await this.chunks.insertMany(userId, source.slice(0, 120), items);
    await this.indexRows(inserted);
    return { added: inserted.length, skipped: pieces.length - inserted.length };
  }

  async recall(userId: string, query: string, topK = PAI_RECALL_TOP_K_DEFAULT): Promise<RecallResult[]> {
    const k = Math.min(Math.max(1, topK), PAI_RECALL_TOP_K_MAX);
    const [vector] = await this.embeddings.embed([query.slice(0, 500)]);
    if (vector === undefined) return [];
    const hits = await this.vectors.query(vector, k, { userId, kind: 'chunk' });
    const rows = await this.chunks.findMany(userId, hits.map((hit) => hit.refId));
    const byId = new Map(rows.map((row) => [row.id, row]));
    return hits.flatMap((hit) => {
      const row = byId.get(hit.refId);
      return row ? [{ text: row.content, source: row.source, score: hit.score }] : [];
    });
  }

  list(userId: string, limit = 200): Promise<PaiChunk[]> {
    return this.chunks.list(userId, limit);
  }

  async remove(userId: string, id: string): Promise<void> {
    if (!(await this.chunks.delete(userId, id))) throw new ItemNotFoundError('Trecho');
    await this.vectors.delete([`chunk:${id}`]).catch(() => undefined);
  }

  async removeAll(userId: string): Promise<number> {
    const ids = await this.chunks.deleteAll(userId);
    await this.vectors.delete(ids.map((id) => `chunk:${id}`)).catch(() => undefined);
    return ids.length;
  }

  /** Reindexa os trechos do usuário a partir do Postgres (R14). */
  async reindex(userId: string): Promise<number> {
    const rows = await this.chunks.list(userId, 5_000);
    await this.indexRows(rows);
    return rows.length;
  }

  private async indexRows(rows: readonly PaiChunk[]): Promise<void> {
    if (rows.length === 0) return;
    const vectors = await this.embeddings.embed(rows.map((row) => row.content));
    await this.vectors.upsert(
      rows.map((row, position) => ({
        id: `chunk:${row.id}`,
        values: vectors[position] ?? [],
        metadata: { userId: row.userId, kind: 'chunk' as const, refId: row.id, text: row.content, source: row.source },
      })),
    );
  }
}
