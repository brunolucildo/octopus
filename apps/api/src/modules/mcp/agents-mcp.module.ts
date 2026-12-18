import { Logger, Module, type DynamicModule } from '@nestjs/common';
import { McpModule } from '@nestjs/mcp';
import { AgentsModule } from '../agents/agents.module.js';
import { loadMcpConfig } from './domain/mcp-config.js';
import { AgentsMcpTools } from './interface/mcp/agents-mcp.tools.js';

export const MCP_SERVER_NAME = 'octopus';
export const MCP_SERVER_VERSION = '1.0.0';

/**
 * Servidor MCP da plataforma (spec 0016/0017): `list_agents`, `create_agent` e `update_agent` em `POST /mcp`
 * (Streamable HTTP, sem estado). É opt-in: sem `MCP_ENABLED=true` o módulo fica vazio e o endpoint não existe.
 *
 * Com MCP ligado, o endpoint exige `Authorization: Bearer <api-key>` de uma conta ativa (spec 0017).
 * O AuthGuard global aplica essa regra para `/mcp`; a checagem de Origin continua valendo.
 */
@Module({})
export class AgentsMcpModule {
  private static readonly logger = new Logger(AgentsMcpModule.name);

  /** Lê `MCP_ENABLED` na montagem da aplicação: valor inválido impede a API de subir. */
  static forRoot(env: Record<string, string | undefined> = process.env): DynamicModule {
    if (!loadMcpConfig(env).enabled) return { module: AgentsMcpModule };

    AgentsMcpModule.logger.warn(
      'MCP habilitado (MCP_ENABLED=true): POST /mcp exige Authorization: Bearer <api-key> de uma conta ativa.',
    );

    return {
      module: AgentsMcpModule,
      imports: [
        AgentsModule,
        McpModule.forRoot({
          name: MCP_SERVER_NAME,
          version: MCP_SERVER_VERSION,
          title: 'Octopus',
          instructions:
            'Gerencia os agentes da plataforma Octopus. Use list_agents para ver os agentes e seus ids, create_agent para criar e update_agent para alterar campos de um agente existente. Requer Authorization: Bearer <api-key>.',
          include: [AgentsMcpModule],
        }),
      ],
      providers: [AgentsMcpTools],
    };
  }
}
