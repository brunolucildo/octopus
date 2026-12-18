export type VectorKind = 'chunk' | 'memory';

export type PersonalVectorRecord = {
  id: string;
  values: number[];
  metadata: { userId: string; kind: VectorKind; refId: string; text: string; source: string };
};

export type PersonalVectorHit = { id: string; refId: string; kind: VectorKind; score: number; text: string; source: string };

/** Vetores do agente pessoal: namespace próprio e filtro por usuário em toda consulta (spec 0022, R11). */
export interface PersonalVectorStore {
  upsert(records: readonly PersonalVectorRecord[]): Promise<void>;
  query(vector: readonly number[], topK: number, filter: { userId: string; kind?: VectorKind }): Promise<PersonalVectorHit[]>;
  delete(ids: readonly string[]): Promise<void>;
  /** Quantos vetores o namespace tem (para detectar um índice que reiniciou vazio). */
  count(): Promise<number>;
}
export const PERSONAL_VECTOR_STORE = Symbol('PERSONAL_VECTOR_STORE');
