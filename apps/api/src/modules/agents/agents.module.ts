import { Module } from '@nestjs/common';
import { CacheModule } from '../cache/cache.module.js';
import { TWO_LAYER_CACHE, type TwoLayerCache } from '../cache/application/ports/two-layer-cache.js';
import { KNOWLEDGE_CACHE_SCOPE, type KnowledgeCacheScope } from '../rag/application/ports/knowledge-cache-scope.js';
import { AuthModule } from '../auth/auth.module.js';
import { RagModule } from '../rag/rag.module.js';
import {
  KNOWLEDGE_SEARCH,
  KNOWLEDGE_SEARCH_ORIGIN,
  type KnowledgeSearch,
} from './application/ports/knowledge-search.js';
import { AGENTS_REPOSITORY } from './application/ports/agents.repository.js';
import { ClearAgentMemoriesUseCase } from './application/use-cases/clear-agent-memories.use-case.js';
import { CreateAgentUseCase } from './application/use-cases/create-agent.use-case.js';
import { DeleteAgentMemoryUseCase } from './application/use-cases/delete-agent-memory.use-case.js';
import { DeleteAgentUseCase } from './application/use-cases/delete-agent.use-case.js';
import { AgentLoop } from './application/agent-loop.js';
import { GuardrailService } from './application/guardrail-service.js';
import { GUARDRAIL_JUDGE } from './application/ports/guardrail-judge.js';
import { GithubDeliveryRegistry } from './application/github-delivery-registry.js';
import { RUN_CLOCK, RunLimiter } from './application/run-limiter.js';
import {
  GITHUB_WEBHOOK_CONFIG,
  loadGithubWebhookConfig,
  ReceiveGithubEventUseCase,
} from './application/use-cases/receive-github-event.use-case.js';
import { GithubWebhookController } from './interface/http/github-webhook.controller.js';
import { parseGithubRepository } from '../shared/github-repository.js';
import { RUN_LIMITS, loadRunLimits } from './domain/run-limits.js';
import { MastraGuardrailJudge } from './infrastructure/mastra-guardrail-judge.js';
import { PendingApprovals } from './application/pending-approvals.js';
import { PendingRunsReconciler } from './application/pending-runs-reconciler.js';
import { RunExecutor } from './application/run-executor.js';
import { ApproveRunUseCase } from './application/use-cases/approve-run.use-case.js';
import { RejectRunUseCase } from './application/use-cases/reject-run.use-case.js';
import {
  REASONING_MODEL,
  REASONING_MODEL_ORIGIN,
  STREAMING_REASONING_MODEL,
  type ReasoningModel,
} from './application/ports/reasoning-model.js';
import { MEMORIES_REPOSITORY } from './application/ports/memories.repository.js';
import { RUNS_REPOSITORY } from './application/ports/runs.repository.js';
import { LATEST_RUNS_READER } from './application/ports/latest-runs-reader.js';
import { RUN_TELEMETRY } from './application/ports/run-telemetry.js';
import { RunTelemetryHub } from './application/run-telemetry-hub.js';
import { GetVisualizationStateUseCase } from './application/use-cases/get-visualization-state.use-case.js';
import { AgentsVisualizationController } from './interface/http/agents-visualization.controller.js';
import { TelemetryGateway } from './interface/ws/telemetry.gateway.js';
import { TOOL_ACCESS_POLICY } from './application/ports/tool-access-policy.js';
import { TOOL_REGISTRY } from './application/ports/tool-registry.js';
import { GetAgentRunUseCase } from './application/use-cases/get-agent-run.use-case.js';
import { GetAgentUseCase } from './application/use-cases/get-agent.use-case.js';
import { ListAgentMemoriesUseCase } from './application/use-cases/list-agent-memories.use-case.js';
import { ListAgentRunsUseCase } from './application/use-cases/list-agent-runs.use-case.js';
import { ListToolsUseCase } from './application/use-cases/list-tools.use-case.js';
import { ListAgentsUseCase } from './application/use-cases/list-agents.use-case.js';
import { RunAgentUseCase } from './application/use-cases/run-agent.use-case.js';
import { UpdateAgentUseCase } from './application/use-cases/update-agent.use-case.js';
import { DrizzleAgentsRepository } from './infrastructure/drizzle-agents.repository.js';
import { DrizzleMemoriesRepository } from './infrastructure/drizzle-memories.repository.js';
import { DrizzleRunsRepository } from './infrastructure/drizzle-runs.repository.js';
import { RagKnowledgeSearch } from './infrastructure/rag-knowledge-search.js';
import { CachedReasoningModel } from './infrastructure/cached-reasoning-model.js';
import { CachedKnowledgeSearch } from './infrastructure/cached-knowledge-search.js';
import { MastraReasoningModel } from './infrastructure/mastra-reasoning-model.js';
import { AiSdkReasoningModel } from './infrastructure/ai-sdk-reasoning-model.js';
import { AgentAllowedToolsPolicy } from './infrastructure/tools/agent-allowed-tools-policy.js';
import { StaticToolRegistry } from './infrastructure/tools/static-tool-registry.js';
import { AgentsController } from './interface/http/agents.controller.js';
import { AgentMemoriesController } from './interface/http/agent-memories.controller.js';
import { AgentRunsController } from './interface/http/agent-runs.controller.js';
import { ToolsController } from './interface/http/tools.controller.js';

@Module({
  imports: [RagModule, CacheModule, AuthModule],
  // `AgentsVisualizationController` vem antes: `/agents/visualization-state` não pode cair em `/agents/:id`.
  controllers: [AgentsVisualizationController, AgentsController, AgentRunsController, AgentMemoriesController, ToolsController, GithubWebhookController],
  providers: [
    {
      provide: AGENTS_REPOSITORY,
      useClass: DrizzleAgentsRepository,
    },
    {
      provide: MEMORIES_REPOSITORY,
      useClass: DrizzleMemoriesRepository,
    },
    {
      provide: RUNS_REPOSITORY,
      useClass: DrizzleRunsRepository,
    },
    // O mesmo repositório lê o último run de cada agente (spec 0018).
    { provide: LATEST_RUNS_READER, useExisting: RUNS_REPOSITORY },
    // Telemetria dos runs para a visualização 3D (spec 0018): em memória, entregue pelo WebSocket.
    RunTelemetryHub,
    { provide: RUN_TELEMETRY, useExisting: RunTelemetryHub },
    GetVisualizationStateUseCase,
    TelemetryGateway,
    // O modelo real fica atrás do cache (spec 0012): quem injeta REASONING_MODEL recebe o decorator.
    {
      provide: REASONING_MODEL_ORIGIN,
      useClass: MastraReasoningModel,
    },
    {
      provide: REASONING_MODEL,
      useFactory: (origin: ReasoningModel, cache: TwoLayerCache) => new CachedReasoningModel(origin, cache),
      inject: [REASONING_MODEL_ORIGIN, TWO_LAYER_CACHE],
    },
    // Adaptador AI SDK do mesmo port, só para os runs do chat (spec 0019, ADR 0020); sem cache: os trechos vêm do provedor.
    { provide: STREAMING_REASONING_MODEL, useClass: AiSdkReasoningModel },
    // Idem para a busca da tool search_knowledge; POST /rag/search usa o caso de uso direto, sem cache.
    {
      provide: KNOWLEDGE_SEARCH_ORIGIN,
      useClass: RagKnowledgeSearch,
    },
    {
      provide: KNOWLEDGE_SEARCH,
      useFactory: (origin: KnowledgeSearch, cache: TwoLayerCache, scope: KnowledgeCacheScope) =>
        new CachedKnowledgeSearch(origin, cache, scope),
      inject: [KNOWLEDGE_SEARCH_ORIGIN, TWO_LAYER_CACHE, KNOWLEDGE_CACHE_SCOPE],
    },
    {
      provide: TOOL_REGISTRY,
      useClass: StaticToolRegistry,
    },
    {
      provide: TOOL_ACCESS_POLICY,
      useClass: AgentAllowedToolsPolicy,
    },
    // Limites de tokens, tempo e concorrência (spec 0014): valor inválido impede a API de subir.
    { provide: RUN_LIMITS, useFactory: () => loadRunLimits(process.env) },
    { provide: RUN_CLOCK, useValue: () => Date.now() },
    { provide: GUARDRAIL_JUDGE, useClass: MastraGuardrailJudge },
    // Receptor do webhook do GitHub (spec 0015): sem segredo ou repositório válido, responde 503.
    { provide: GITHUB_WEBHOOK_CONFIG, useFactory: () => loadGithubWebhookConfig(process.env, parseGithubRepository) },
    GithubDeliveryRegistry,
    ReceiveGithubEventUseCase,
    GuardrailService,
    RunLimiter,
    CreateAgentUseCase,
    ListAgentsUseCase,
    GetAgentUseCase,
    UpdateAgentUseCase,
    DeleteAgentUseCase,
    AgentLoop,
    PendingApprovals,
    RunExecutor,
    PendingRunsReconciler,
    RunAgentUseCase,
    ApproveRunUseCase,
    RejectRunUseCase,
    GetAgentRunUseCase,
    ListAgentRunsUseCase,
    ListAgentMemoriesUseCase,
    DeleteAgentMemoryUseCase,
    ClearAgentMemoriesUseCase,
    ListToolsUseCase,
  ],
  // O módulo MCP (spec 0016) chama os mesmos casos de uso e consulta o catálogo para orientar o cliente.
  // O chat (spec 0019) roteia entre os agentes e roda o escolhido pelo mesmo executor, guardrails e limites.
  exports: [
    CreateAgentUseCase,
    ListAgentsUseCase,
    UpdateAgentUseCase,
    TOOL_REGISTRY,
    AGENTS_REPOSITORY,
    RunExecutor,
    RunLimiter,
    GuardrailService,
    STREAMING_REASONING_MODEL,
    // O agente pessoal (spec 0022) roda sobre o mesmo loop e limites, sem o `RunExecutor` nem `agent_runs`.
    AgentLoop,
    RUN_LIMITS,
  ],
})
export class AgentsModule {}
