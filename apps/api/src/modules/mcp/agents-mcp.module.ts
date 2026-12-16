import { Logger, Module, type DynamicModule } from '@nestjs/common';
import { McpModule } from '@nestjs/mcp';
import { AgentsModule } from '../agents/agents.module.js';
import { Public } from '../auth/interface/http/public.decorator.js';
import { loadMcpConfig } from './domain/mcp-config.js';
import { AgentsMcpTools } from './interface/mcp/agents-mcp.tools.js';

export const MCP_SERVER_NAME = 'multi-agents';
export const MCP_SERVER_VERSION = '1.0.0';

/**
 * Servidor MCP da plataforma (spec 0016, ADR 0018): `list_agents`, `create_agent` e `update_agent` em `POST /mcp`
 * (Streamable HTTP, sem estado). É opt-in: sem `MCP_ENABLED=true` o módulo fica vazio e o endpoint não existe.
 *
 * O endpoint é **público de propósito** (decisão da spec: sem autenticação nesta fase). `@Public()` é a única exceção
 * à regra "toda rota exige sessão" e vale só com a flag ligada; o `Origin` do guard global segue valendo.
 */
@Module({})
export class AgentsMcpModule {
  private static readonly logger = new Logger(AgentsMcpModule.name);

  /** Lê `MCP_ENABLED` na montagem da aplicação: valor inválido impede a API de subir. */
  static forRoot(env: Record<string, string | undefined> = process.env): DynamicModule {
    if (!loadMcpConfig(env).enabled) return { module: AgentsMcpModule };

    AgentsMcpModule.logger.warn(
      'MCP habilitado (MCP_ENABLED=true): POST /mcp aceita criar e editar agentes SEM autenticação. Use só em ambiente local ou de confiança.',
    );

    return {
      module: AgentsMcpModule,
      imports: [
        AgentsModule,
        McpModule.forRoot({
          name: MCP_SERVER_NAME,
          version: MCP_SERVER_VERSION,
          title: 'Multi-Agents',
          instructions:
            'Gerencia os agentes da plataforma multi-agents. Use list_agents para ver os agentes e seus ids, create_agent para criar e update_agent para alterar campos de um agente existente.',
          include: [AgentsMcpModule],
          decorators: [Public()],
        }),
      ],
      providers: [AgentsMcpTools],
    };
  }
}
