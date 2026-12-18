import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module.js';
import { AGENT_ROUTER } from './application/ports/agent-router.js';
import { StartChatTurnUseCase } from './application/start-chat-turn.use-case.js';
import { TypesafeJevRouter } from './infrastructure/typesafe-jev-router.js';
import { ChatController } from './interface/http/chat.controller.js';

/**
 * Chat com roteamento Jev (spec 0019, ADR 0020): `POST /chat` escolhe o agente pelo Jev e roda o run pelo mesmo
 * executor, guardrails e limites do módulo de agentes, com o adaptador AI SDK no lugar do modelo.
 */
@Module({
  imports: [AgentsModule],
  controllers: [ChatController],
  providers: [{ provide: AGENT_ROUTER, useFactory: () => new TypesafeJevRouter() }, StartChatTurnUseCase],
})
export class ChatModule {}
