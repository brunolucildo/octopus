import { Module } from '@nestjs/common';
import { CacheModule } from '../cache/cache.module.js';
import { EMBEDDING_PROVIDER } from './application/ports/embedding-provider.js';
import { KNOWLEDGE_CACHE_SCOPE, type KnowledgeCacheScope } from './application/ports/knowledge-cache-scope.js';
import { FILE_TEXT_EXTRACTOR } from './application/ports/file-text-extractor.js';
import { VECTOR_STORE } from './application/ports/vector-store.js';
import { SourceIngestionService } from './application/source-ingestion.service.js';
import { DeleteSourceUseCase } from './application/use-cases/delete-source.use-case.js';
import { IngestFileUseCase } from './application/use-cases/ingest-file.use-case.js';
import { IngestTextUseCase } from './application/use-cases/ingest-text.use-case.js';
import { ListSourcesUseCase } from './application/use-cases/list-sources.use-case.js';
import { SearchKnowledgeUseCase } from './application/use-cases/search-knowledge.use-case.js';
import { DocumentTextExtractor } from './infrastructure/document-text-extractor.js';
import { OpenAiEmbeddingProvider } from './infrastructure/openai-embedding.provider.js';
import { PineconeVectorStore } from './infrastructure/pinecone-vector-store.js';
import { loadRagConfig, RAG_CONFIG, type RagConfig } from './infrastructure/rag-config.js';
import { RagController } from './interface/http/rag.controller.js';

/** Base de conhecimento (spec 0011). A conexão com o Pinecone é preguiçosa: a API sobe sem o Docker. */
@Module({
  imports: [CacheModule],
  controllers: [RagController],
  providers: [
    { provide: RAG_CONFIG, useFactory: () => loadRagConfig() },
    {
      provide: EMBEDDING_PROVIDER,
      useFactory: (config: RagConfig) => new OpenAiEmbeddingProvider(config),
      inject: [RAG_CONFIG],
    },
    {
      provide: VECTOR_STORE,
      useFactory: (config: RagConfig) => new PineconeVectorStore(config),
      inject: [RAG_CONFIG],
    },
    { provide: FILE_TEXT_EXTRACTOR, useClass: DocumentTextExtractor },
    // O que entra na chave do cache da busca além da pergunta (spec 0012); lido pelo módulo de agentes.
    {
      provide: KNOWLEDGE_CACHE_SCOPE,
      useFactory: (config: RagConfig): KnowledgeCacheScope => ({
        embeddingModel: config.embeddingModel,
        indexName: config.indexName,
      }),
      inject: [RAG_CONFIG],
    },
    SourceIngestionService,
    IngestTextUseCase,
    IngestFileUseCase,
    ListSourcesUseCase,
    DeleteSourceUseCase,
    SearchKnowledgeUseCase,
  ],
  // O agente pessoal (spec 0022) reaproveita embeddings e configuração do Pinecone, com port e namespace próprios.
  exports: [SearchKnowledgeUseCase, KNOWLEDGE_CACHE_SCOPE, EMBEDDING_PROVIDER, RAG_CONFIG],
})
export class RagModule {}
