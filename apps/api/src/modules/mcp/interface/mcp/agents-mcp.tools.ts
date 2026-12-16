import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { Tool } from '@nestjs/mcp';
import { CreateAgentUseCase } from '../../../agents/application/use-cases/create-agent.use-case.js';
import { ListAgentsUseCase } from '../../../agents/application/use-cases/list-agents.use-case.js';
import { UpdateAgentUseCase } from '../../../agents/application/use-cases/update-agent.use-case.js';
import { TOOL_REGISTRY } from '../../../agents/application/ports/tool-registry.js';
import type { ToolRegistry } from '../../../agents/application/ports/tool-registry.js';
import { AgentValidationError } from '../../../agents/domain/errors.js';
import { toAgentResponse } from '../../../agents/interface/http/agent.response.js';
import { createAgentSchema, type CreateAgentBody } from '../../../agents/interface/http/agent.schemas.js';
import { mapMcpError, type McpErrorOutcome } from './map-mcp-error.js';
import { updateAgentMcpSchema, type UpdateAgentMcpInput } from './agents-mcp.schemas.js';

const UNKNOWN_TOOL_DETAIL = 'allowedTools: Tool desconhecida';

function toolResult(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
}

/**
 * Tools MCP de agentes (spec 0016). Só orquestram: validam pelo schema (feito pelo pacote), chamam o caso de uso
 * existente e traduzem o resultado ou o erro. Nenhuma regra de agente mora aqui.
 *
 * O log de cada chamada traz só a tool, o desfecho, o `agentId` e a duração: nunca o conteúdo do agente (R12).
 */
@Injectable()
export class AgentsMcpTools {
  private readonly logger = new Logger(AgentsMcpTools.name);

  constructor(
    private readonly createAgent: CreateAgentUseCase,
    private readonly listAgents: ListAgentsUseCase,
    private readonly updateAgent: UpdateAgentUseCase,
    @Inject(TOOL_REGISTRY)
    private readonly toolRegistry: ToolRegistry,
  ) {}

  @Tool({
    name: 'list_agents',
    title: 'Listar agentes',
    description:
      'Lista todos os agentes da plataforma, sem filtro nem paginação. Devolve { agents: [...] } com id, name, description, instructions, model, temperature, executionMode, defaultPrompt, allowedTools, requiresApproval, guardrails, trigger, status, createdAt e updatedAt. Lista vazia quando não há agentes. Use o id daqui em update_agent.',
    annotations: { readOnlyHint: true, openWorldHint: false },
  })
  async list(): Promise<CallToolResult> {
    return this.track('list_agents', async () => {
      const agents = await this.listAgents.execute();
      return { result: toolResult({ agents: agents.map(toAgentResponse) }) };
    });
  }

  @Tool({
    name: 'create_agent',
    title: 'Criar agente',
    description:
      'Cria um agente. Obrigatórios: name (único, até 120 caracteres) e instructions (o prompt de sistema). Padrões: status "active", model "gpt-4.1-mini", temperature 1.0, executionMode "loop", allowedTools [], requiresApproval false, guardrails { judge: false, pii: "flag" }, sem trigger. Um trigger cron exige defaultPrompt. Não coloque chaves, tokens ou senhas nos textos. Devolve { agent } com o agente criado.',
    inputSchema: createAgentSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  })
  async create(input: CreateAgentBody): Promise<CallToolResult> {
    return this.track('create_agent', async () => {
      const agent = await this.createAgent.execute(input);
      return { result: toolResult({ agent: toAgentResponse(agent) }), agentId: agent.id };
    });
  }

  @Tool({
    name: 'update_agent',
    title: 'Atualizar agente',
    description:
      'Atualiza parcialmente um agente existente: informe o id (de list_agents) e ao menos um campo; só os campos enviados mudam. Null limpa description, defaultPrompt e trigger. As mesmas regras de create_agent valem (nome único, trigger válido, cron exige defaultPrompt, allowedTools do catálogo, sem segredos). Devolve { agent } com o agente atualizado.',
    inputSchema: updateAgentMcpSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  })
  async update(input: UpdateAgentMcpInput): Promise<CallToolResult> {
    const { id, ...fields } = input;
    return this.track(
      'update_agent',
      async () => {
        const agent = await this.updateAgent.execute(id, fields);
        return { result: toolResult({ agent: toAgentResponse(agent) }), agentId: agent.id };
      },
      id,
    );
  }

  private async track(
    tool: string,
    run: () => Promise<{ result: CallToolResult; agentId?: string }>,
    requestedAgentId?: string,
  ): Promise<CallToolResult> {
    const startedAt = Date.now();
    try {
      const { result, agentId } = await run();
      this.logCall(tool, 'ok', startedAt, agentId ?? requestedAgentId);
      return result;
    } catch (error) {
      const { exception, outcome } = mapMcpError(error, this.validationHints(error));
      this.logCall(tool, outcome, startedAt, requestedAgentId, outcome === 'internal' ? errorName(error) : undefined);
      throw exception;
    }
  }

  /** O cliente MCP não tem o catálogo (`GET /tools` exige sessão): o erro de tool desconhecida lista os ids válidos. */
  private validationHints(error: unknown): string[] {
    if (!(error instanceof AgentValidationError)) return [];
    if (!error.details.some((detail) => detail.startsWith(UNKNOWN_TOOL_DETAIL))) return [];
    const ids = this.toolRegistry.list().map((tool) => tool.id);
    return [`allowedTools: Ids válidos: ${ids.join(', ')}.`];
  }

  private logCall(
    tool: string,
    outcome: 'ok' | McpErrorOutcome,
    startedAt: number,
    agentId?: string,
    errorType?: string,
  ): void {
    const entry = {
      event: 'agents.mcp.tool',
      tool,
      outcome,
      ...(agentId !== undefined ? { agentId } : {}),
      durationMs: Date.now() - startedAt,
      ...(errorType !== undefined ? { errorType } : {}),
    };
    if (outcome === 'internal') {
      this.logger.error(entry);
    } else {
      this.logger.log(entry);
    }
  }
}

/** Só o nome do tipo do erro: a mensagem de erro de banco pode trazer o SQL com o conteúdo do agente. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
