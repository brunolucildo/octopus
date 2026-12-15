import type { SearchHit, Source, VectorRecord } from '../../domain/source.js';

export interface VectorStore {
  /** Grava os registros na ordem recebida. Cria o índice se ele ainda não existir. */
  upsert(records: readonly VectorRecord[]): Promise<void>;
  /** Fontes ingeridas (derivadas do trecho `#0` de cada uma), da mais recente para a mais antiga. */
  listSources(): Promise<Source[]>;
  /** Remove todos os vetores da fonte (por prefixo de id) e devolve quantos removeu. */
  deleteSource(sourceId: string): Promise<number>;
  /** Trechos mais próximos do vetor, do mais para o menos relevante. */
  query(vector: readonly number[], topK: number): Promise<SearchHit[]>;
}

export const VECTOR_STORE = Symbol('VECTOR_STORE');
