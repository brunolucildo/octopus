export interface EmbeddingProvider {
  /** Um vetor por texto, na mesma ordem. Lança `EmbeddingsNotConfiguredError` ou `EmbeddingsFailedError`. */
  embed(texts: readonly string[], signal?: AbortSignal): Promise<number[][]>;
}

export const EMBEDDING_PROVIDER = Symbol('EMBEDDING_PROVIDER');
