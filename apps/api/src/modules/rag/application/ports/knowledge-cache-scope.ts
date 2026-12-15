/**
 * O que, além da pergunta, muda o resultado de uma busca e por isso entra na chave do cache (spec 0012):
 * trocar o modelo de embedding ou o índice do Pinecone nunca serve resultado do anterior.
 */
export type KnowledgeCacheScope = { embeddingModel: string; indexName: string };

export const KNOWLEDGE_CACHE_SCOPE = Symbol('KNOWLEDGE_CACHE_SCOPE');
