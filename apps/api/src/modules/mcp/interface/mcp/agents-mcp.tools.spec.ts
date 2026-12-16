import type { MockInstance } from 'vitest';
import { BadRequestException, ConflictException, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import type { CreateAgentUseCase } from '../../../agents/application/use-cases/create-agent.use-case.js';
import type { ListAgentsUseCase } from '../../../agents/application/use-cases/list-agents.use-case.js';
import type { UpdateAgentUseCase } from '../../../agents/application/use-cases/update-agent.use-case.js';
import type { ToolRegistry } from '../../../agents/application/ports/tool-registry.js';
import { DEFAULT_AGENT_GUARDRAILS, type Agent } from '../../../agents/domain/agent.js';
import { AgentNameConflictError, AgentNotFoundError, AgentValidationError } from '../../../agents/domain/errors.js';
import { toAgentResponse } from '../../../agents/interface/http/agent.response.js';
import { AgentsMcpTools } from './agents-mcp.tools.js';
import { INTERNAL_ERROR_MESSAGE } from './map-mcp-error.js';

const SECRET_TEXT = 'instrucoes-confidenciais-do-agente';

function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Triagem',
    description: null,
    instructions: SECRET_TEXT,
    model: 'gpt-4.1-mini',
    temperature: 1,
    executionMode: 'loop',
    defaultPrompt: null,
    allowedTools: [],
    requiresApproval: false,
    guardrails: DEFAULT_AGENT_GUARDRAILS,
    trigger: null,
    status: 'active',
    createdAt: new Date('2026-12-09T12:00:00.000Z'),
    updatedAt: new Date('2026-12-09T13:00:00.000Z'),
    ...overrides,
  };
}

function setup() {
  const createAgent = { execute: vi.fn() };
  const listAgents = { execute: vi.fn() };
  const updateAgent = { execute: vi.fn() };
  const registry: ToolRegistry = { list: () => [{ id: 'note' }, { id: 'remember' }] as unknown as ReturnType<ToolRegistry['list']> };
  const tools = new AgentsMcpTools(
    createAgent as unknown as CreateAgentUseCase,
    listAgents as unknown as ListAgentsUseCase,
    updateAgent as unknown as UpdateAgentUseCase,
    registry,
  );
  return { tools, createAgent, listAgents, updateAgent };
}

describe('AgentsMcpTools', () => {
  let log: MockInstance<Logger['log']>;
  let logError: MockInstance<Logger['error']>;

  beforeEach(() => {
    log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const loggedText = () => JSON.stringify([...log.mock.calls, ...logError.mock.calls]);

  describe('list_agents', () => {
    it('devolve os agentes com o mesmo contrato da API REST, em dado estruturado e em texto', async () => {
      const { tools, listAgents } = setup();
      const agents = [agent(), agent({ id: '00000000-0000-4000-8000-000000000002', name: 'Revisor' })];
      listAgents.execute.mockResolvedValue(agents);

      const result = await tools.list();

      const expected = { agents: agents.map(toAgentResponse) };
      expect(result.structuredContent).toEqual(expected);
      expect(result.isError).toBeUndefined();
      expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(expected) }]);
    });

    it('devolve lista vazia, sem erro, quando não há agentes', async () => {
      const { tools, listAgents } = setup();
      listAgents.execute.mockResolvedValue([]);

      const result = await tools.list();

      expect(result.structuredContent).toEqual({ agents: [] });
      expect(result.isError).toBeUndefined();
    });
  });

  describe('create_agent', () => {
    it('cria pelo caso de uso e devolve o agente criado', async () => {
      const { tools, createAgent } = setup();
      createAgent.execute.mockResolvedValue(agent());

      const result = await tools.create({ name: 'Triagem', instructions: SECRET_TEXT });

      expect(createAgent.execute).toHaveBeenCalledWith({ name: 'Triagem', instructions: SECRET_TEXT });
      expect(result.structuredContent).toEqual({ agent: toAgentResponse(agent()) });
    });

    it('nome duplicado vira conflito com a mensagem da API', async () => {
      const { tools, createAgent } = setup();
      createAgent.execute.mockRejectedValue(new AgentNameConflictError('Triagem'));

      const failure = tools.create({ name: 'Triagem', instructions: 'i' });

      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toThrow('Já existe um agente com o nome "Triagem".');
    });

    it('validação lista cada detalhe e, para tool desconhecida, os ids válidos do catálogo', async () => {
      const { tools, createAgent } = setup();
      createAgent.execute.mockRejectedValue(
        new AgentValidationError(['allowedTools: Tool desconhecida: "x".', 'defaultPrompt: Prompt padrão é obrigatório quando o trigger é cron.']),
      );

      const failure = tools.create({ name: 'A', instructions: 'i' });

      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(failure).rejects.toThrow(
        'Dados inválidos para agente. allowedTools: Tool desconhecida: "x". defaultPrompt: Prompt padrão é obrigatório quando o trigger é cron. allowedTools: Ids válidos: note, remember.',
      );
    });

    it('validação sem tool desconhecida não acrescenta ids do catálogo', async () => {
      const { tools, createAgent } = setup();
      createAgent.execute.mockRejectedValue(new AgentValidationError(['defaultPrompt: Prompt padrão é obrigatório quando o trigger é cron.']));

      await expect(tools.create({ name: 'A', instructions: 'i' })).rejects.toThrow(
        'Dados inválidos para agente. defaultPrompt: Prompt padrão é obrigatório quando o trigger é cron.',
      );
    });
  });

  describe('update_agent', () => {
    it('separa o id dos campos e chama o caso de uso de atualização', async () => {
      const { tools, updateAgent } = setup();
      updateAgent.execute.mockResolvedValue(agent({ status: 'inactive' }));
      const id = '00000000-0000-4000-8000-000000000001';

      const result = await tools.update({ id, status: 'inactive', trigger: null });

      expect(updateAgent.execute).toHaveBeenCalledWith(id, { status: 'inactive', trigger: null });
      expect(result.structuredContent).toEqual({ agent: toAgentResponse(agent({ status: 'inactive' })) });
    });

    it('agente inexistente vira não encontrado com a mensagem da API', async () => {
      const { tools, updateAgent } = setup();
      updateAgent.execute.mockRejectedValue(new AgentNotFoundError('abc'));

      const failure = tools.update({ id: '00000000-0000-4000-8000-0000000000aa', status: 'inactive' });

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toThrow('Agente não encontrado: abc');
    });
  });

  describe('erro inesperado e logs', () => {
    it('devolve mensagem genérica em pt-BR sem o texto do erro original e registra só o tipo', async () => {
      const { tools, createAgent } = setup();
      createAgent.execute.mockRejectedValue(new Error(`Failed query: insert into agents (instructions) values ('${SECRET_TEXT}')`));

      const failure = tools.create({ name: 'A', instructions: SECRET_TEXT });

      await expect(failure).rejects.toBeInstanceOf(InternalServerErrorException);
      await expect(failure).rejects.toThrow(INTERNAL_ERROR_MESSAGE);
      expect(logError).toHaveBeenCalledTimes(1);
      expect(logError.mock.calls[0][0]).toMatchObject({
        event: 'agents.mcp.tool',
        tool: 'create_agent',
        outcome: 'internal',
        errorType: 'Error',
      });
      expect(loggedText()).not.toContain(SECRET_TEXT);
      expect(loggedText()).not.toContain('Failed query');
    });

    it('o log de cada chamada traz tool, desfecho, agentId e duração, e nunca o conteúdo do agente', async () => {
      const { tools, createAgent, listAgents, updateAgent } = setup();
      createAgent.execute.mockResolvedValue(agent());
      listAgents.execute.mockResolvedValue([agent()]);
      updateAgent.execute.mockResolvedValue(agent());

      await tools.create({ name: 'Triagem', description: SECRET_TEXT, instructions: SECRET_TEXT });
      await tools.list();
      await tools.update({ id: '00000000-0000-4000-8000-000000000001', instructions: SECRET_TEXT });

      const entries = log.mock.calls.map((call) => call[0] as Record<string, unknown>);
      expect(entries).toHaveLength(3);
      expect(entries.map((entry) => entry.tool)).toEqual(['create_agent', 'list_agents', 'update_agent']);
      for (const entry of entries) {
        expect(entry).toMatchObject({ event: 'agents.mcp.tool', outcome: 'ok' });
        expect(typeof entry.durationMs).toBe('number');
      }
      expect(entries[0].agentId).toBe('00000000-0000-4000-8000-000000000001');
      expect(entries[1]).not.toHaveProperty('agentId');
      expect(loggedText()).not.toContain(SECRET_TEXT);
    });

    it('registra o desfecho dos erros previstos sem nível de erro', async () => {
      const { tools, createAgent } = setup();
      createAgent.execute.mockRejectedValue(new AgentNameConflictError('Triagem'));

      await expect(tools.create({ name: 'Triagem', instructions: 'i' })).rejects.toBeInstanceOf(ConflictException);

      expect(logError).not.toHaveBeenCalled();
      expect(log.mock.calls[0][0]).toMatchObject({ tool: 'create_agent', outcome: 'conflict' });
    });
  });
});
