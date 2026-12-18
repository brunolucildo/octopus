import { Module } from '@nestjs/common';
import { createObserveModule } from '@nestjs/observe';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AgentsModule } from './modules/agents/agents.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CacheModule } from './modules/cache/cache.module.js';
import { ChatModule } from './modules/chat/chat.module.js';
import { AgentsMcpModule } from './modules/mcp/agents-mcp.module.js';
import { PersonalAiModule } from './modules/personal-ai/personal-ai.module.js';
import { RagModule } from './modules/rag/rag.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'api',
    }),
    DrizzleModule.forRootAsync({
      useFactory: () => ({
        drizzle,
        connection: process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/octopus',
        autoCloseConnection: true,
      }),
    }),
    AuthModule,
    CacheModule,
    AgentsModule,
    RagModule,
    ChatModule,
    PersonalAiModule,
    // Opt-in (`MCP_ENABLED`, padrão desligado): sem a flag é um módulo vazio (spec 0016).
    AgentsMcpModule.forRoot(),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
