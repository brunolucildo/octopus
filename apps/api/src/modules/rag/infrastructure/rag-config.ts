export type RagConfig = {
  /** Endereço do controle do Pinecone Local. */
  controllerUrl: string;
  /** Valor fictício aceito pelo Pinecone Local; mesmo assim nunca vai a log ou resposta. */
  apiKey: string;
  indexName: string;
  embeddingModel: string;
  /** `undefined` para modelo desconhecido: o índice não pode ser criado nesse caso. */
  dimension: number | undefined;
};

export const RAG_CONFIG = Symbol('RAG_CONFIG');

const EMBEDDING_DIMENSIONS: Readonly<Record<string, number>> = {
  'text-embedding-3-small': 1536,
  'text-embedding-3-large': 3072,
  'text-embedding-ada-002': 1536,
};

type Env = Readonly<Record<string, string | undefined>>;

function valueOrDefault(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

export function loadRagConfig(env: Env = process.env): RagConfig {
  const embeddingModel = valueOrDefault(env.RAG_EMBEDDING_MODEL, 'text-embedding-3-small');
  return {
    controllerUrl: valueOrDefault(env.PINECONE_CONTROLLER_URL, 'http://localhost:5080').replace(/\/+$/, ''),
    apiKey: valueOrDefault(env.PINECONE_API_KEY, 'pclocal'),
    indexName: valueOrDefault(env.PINECONE_INDEX_NAME, 'multi-agents-rag'),
    embeddingModel,
    dimension: EMBEDDING_DIMENSIONS[embeddingModel],
  };
}
