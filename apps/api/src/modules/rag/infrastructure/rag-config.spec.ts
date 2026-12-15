import { loadRagConfig } from './rag-config.js';

describe('loadRagConfig', () => {
  it('usa os defaults sem nenhuma variável', () => {
    expect(loadRagConfig({})).toEqual({
      controllerUrl: 'http://localhost:5080',
      apiKey: 'pclocal',
      indexName: 'multi-agents-rag',
      embeddingModel: 'text-embedding-3-small',
      dimension: 1536,
    });
  });

  it('trata valores vazios como ausentes e tira barra final da URL', () => {
    const config = loadRagConfig({ PINECONE_CONTROLLER_URL: 'http://pinecone:5080//', PINECONE_INDEX_NAME: '  ', RAG_EMBEDDING_MODEL: '' });
    expect(config.controllerUrl).toBe('http://pinecone:5080');
    expect(config.indexName).toBe('multi-agents-rag');
    expect(config.embeddingModel).toBe('text-embedding-3-small');
  });

  it('deriva a dimensão do modelo e deixa indefinida para modelo desconhecido', () => {
    expect(loadRagConfig({ RAG_EMBEDDING_MODEL: 'text-embedding-3-large' }).dimension).toBe(3072);
    expect(loadRagConfig({ RAG_EMBEDDING_MODEL: 'outro-modelo' }).dimension).toBeUndefined();
  });
});
