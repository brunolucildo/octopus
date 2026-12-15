import type { EmbeddingProvider } from '../../src/modules/rag/application/ports/embedding-provider.js';
import type { VectorStore } from '../../src/modules/rag/application/ports/vector-store.js';
import {
  isSourceRecordId,
  sourcePrefix,
  toSource,
  type SearchHit,
  type Source,
  type VectorRecord,
} from '../../src/modules/rag/domain/source.js';

export const FAKE_DIMENSION = 16;

/** Embedding determinístico por hash de palavras (bag of words): textos parecidos ficam próximos. Sem rede. */
export function fakeVector(text: string): number[] {
  const vector = Array.from({ length: FAKE_DIMENSION }, () => 0);
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    let hash = 0;
    for (const char of word) hash = (hash * 31 + char.codePointAt(0)!) % 9973;
    vector[hash % FAKE_DIMENSION] += 1;
  }
  return vector.some((value) => value !== 0) ? vector : vector.map((_, index) => (index === 0 ? 1 : 0));
}

export class FakeEmbeddingProvider implements EmbeddingProvider {
  calls: string[][] = [];
  failWith: Error | null = null;

  async embed(texts: readonly string[]): Promise<number[][]> {
    this.calls.push([...texts]);
    if (this.failWith) throw this.failWith;
    return texts.map(fakeVector);
  }
}

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index += 1) {
    dot += (a[index] ?? 0) * (b[index] ?? 0);
    normA += (a[index] ?? 0) ** 2;
    normB += (b[index] ?? 0) ** 2;
  }
  return normA === 0 || normB === 0 ? 0 : dot / Math.sqrt(normA * normB);
}

export class InMemoryVectorStore implements VectorStore {
  records = new Map<string, VectorRecord>();
  upsertCalls: VectorRecord[][] = [];
  failUpsertAfter: number | null = null;
  failDelete = false;
  failWith: Error | null = null;

  async upsert(records: readonly VectorRecord[]): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.upsertCalls.push([...records]);
    let written = 0;
    for (const record of records) {
      if (this.failUpsertAfter !== null && written >= this.failUpsertAfter) throw new Error('falha simulada de gravação');
      this.records.set(record.id, record);
      written += 1;
    }
  }

  async listSources(): Promise<Source[]> {
    if (this.failWith) throw this.failWith;
    return [...this.records.values()]
      .filter((record) => isSourceRecordId(record.id))
      .map((record) => toSource(record.metadata))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async deleteSource(sourceId: string): Promise<number> {
    if (this.failWith) throw this.failWith;
    if (this.failDelete) throw new Error('falha simulada de remoção');
    const ids = [...this.records.keys()].filter((id) => id.startsWith(sourcePrefix(sourceId)));
    for (const id of ids) this.records.delete(id);
    return ids.length;
  }

  async query(vector: readonly number[], topK: number): Promise<SearchHit[]> {
    if (this.failWith) throw this.failWith;
    return [...this.records.values()]
      .map((record) => ({
        sourceId: record.metadata.sourceId,
        sourceName: record.metadata.sourceName,
        chunkIndex: record.metadata.chunkIndex,
        score: cosine(vector, record.values),
        text: record.metadata.text,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }
}
