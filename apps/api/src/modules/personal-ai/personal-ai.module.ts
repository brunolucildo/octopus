import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module.js';
import { RagModule } from '../rag/rag.module.js';
import { RAG_CONFIG, type RagConfig } from '../rag/infrastructure/rag-config.js';
import { KnowledgeService } from './application/knowledge.service.js';
import { MemoryService } from './application/memory.service.js';
import { PersonalChatService } from './application/personal-chat.service.js';
import { PersonalConversationsService } from './application/personal-conversations.service.js';
import { PersonalDbService } from './application/personal-db.service.js';
import { PersonalTurnService } from './application/personal-turn.service.js';
import { SPEECH_TO_TEXT, TEXT_COMPLETION, TEXT_TO_SPEECH } from './application/ports/ai-ports.js';
import { PERSONAL_DB, type PersonalDb } from './application/ports/personal-db.js';
import { PERSONAL_VECTOR_STORE } from './application/ports/personal-vector-store.js';
import {
  APPROVALS_REPOSITORY,
  AUDIT_REPOSITORY,
  CHUNKS_REPOSITORY,
  CONSENTS_REPOSITORY,
  CONVERSATIONS_REPOSITORY,
  MEMORIES_REPOSITORY,
} from './application/ports/repositories.js';
import {
  DrizzleApprovalsRepository,
  DrizzleAuditRepository,
  DrizzleChunksRepository,
  DrizzleConsentsRepository,
  DrizzleConversationsRepository,
  DrizzleMemoriesRepository,
} from './infrastructure/drizzle-repositories.js';
import { AiSdkTextCompletion, OpenAiSpeechToText, OpenAiTextToSpeech } from './infrastructure/openai-adapters.js';
import { loadPersonalAiConfig, PERSONAL_AI_CONFIG, type PersonalAiConfig } from './infrastructure/personal-ai-config.js';
import { PgPersonalDb } from './infrastructure/pg-personal-db.js';
import { PineconePersonalVectorStore } from './infrastructure/pinecone-personal-vector-store.js';
import { PersonalAiController } from './interface/http/personal-ai.controller.js';

/**
 * Agente pessoal (spec 0022): agente fixo em código sobre o `AgentLoop`, com banco isolado por role, aprendizado,
 * web e voz. Configuração inválida impede a API de subir; sem `PERSONAL_AI_DATABASE_URL` só as ferramentas de banco
 * ficam desligadas.
 */
@Module({
  imports: [AgentsModule, RagModule],
  controllers: [PersonalAiController],
  providers: [
    // Valor inválido de `PERSONAL_AI_*` lança aqui, na subida.
    { provide: PERSONAL_AI_CONFIG, useFactory: () => loadPersonalAiConfig(process.env) },
    { provide: PERSONAL_DB, useFactory: (config: PersonalAiConfig) => new PgPersonalDb(config.databaseUrl), inject: [PERSONAL_AI_CONFIG] },
    // Pinecone: índice e cliente do RAG, namespace e filtro próprios.
    { provide: PERSONAL_VECTOR_STORE, useFactory: (config: RagConfig) => PineconePersonalVectorStore.create(config), inject: [RAG_CONFIG] },
    { provide: TEXT_COMPLETION, useFactory: (config: PersonalAiConfig) => new AiSdkTextCompletion(config), inject: [PERSONAL_AI_CONFIG] },
    { provide: SPEECH_TO_TEXT, useFactory: (config: PersonalAiConfig) => new OpenAiSpeechToText(config), inject: [PERSONAL_AI_CONFIG] },
    { provide: TEXT_TO_SPEECH, useFactory: (config: PersonalAiConfig) => new OpenAiTextToSpeech(config), inject: [PERSONAL_AI_CONFIG] },
    { provide: CONVERSATIONS_REPOSITORY, useClass: DrizzleConversationsRepository },
    { provide: MEMORIES_REPOSITORY, useClass: DrizzleMemoriesRepository },
    { provide: CHUNKS_REPOSITORY, useClass: DrizzleChunksRepository },
    { provide: APPROVALS_REPOSITORY, useClass: DrizzleApprovalsRepository },
    { provide: AUDIT_REPOSITORY, useClass: DrizzleAuditRepository },
    { provide: CONSENTS_REPOSITORY, useClass: DrizzleConsentsRepository },
    PersonalDbService,
    MemoryService,
    KnowledgeService,
    PersonalTurnService,
    PersonalChatService,
    PersonalConversationsService,
  ],
})
export class PersonalAiModule implements OnApplicationShutdown {
  constructor(@Inject(PERSONAL_DB) private readonly db: PersonalDb) {}

  async onApplicationShutdown(): Promise<void> {
    if (this.db instanceof PgPersonalDb) await this.db.close();
  }
}
