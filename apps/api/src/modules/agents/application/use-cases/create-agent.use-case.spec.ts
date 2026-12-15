import { CreateAgentUseCase } from './create-agent.use-case.js';
import { z } from 'zod';
import { AgentNameConflictError, AgentValidationError } from '../../domain/errors.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import type { Agent } from '../../domain/agent.js';
import type { ToolRegistry } from '../ports/tool-registry.js';

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Agente',
    description: null,
    instructions: 'instr',
    model: 'gpt-4.1-mini',
    temperature: 1,
    executionMode: 'loop',
    defaultPrompt: null,
    allowedTools: [],
    requiresApproval: false,
    guardrails: { judge: false, pii: 'flag' },
    trigger: null,
    status: 'active',
    createdAt: new Date('2026-12-09T00:00:00.000Z'),
    updatedAt: new Date('2026-12-09T00:00:00.000Z'),
    ...overrides,
  };
}

const noTools: ToolRegistry = { list: () => [] };

describe('CreateAgentUseCase', () => {
  it('normaliza nome e cria agente', async () => {
    const create = vi.fn(async (input: { name: string }) => makeAgent({ ...input, name: input.name }));
    const findByName = vi.fn(async () => null);
    const repo: AgentsRepository = {
      create: create as unknown as AgentsRepository['create'],
      findAll: vi.fn(),
      findById: vi.fn(),
      findByName,
      update: vi.fn(),
      delete: vi.fn(),
    };

    const useCase = new CreateAgentUseCase(repo, noTools);
    const result = await useCase.execute({ name: '  Novo  ', instructions: '  Fazer  ' });

    expect(findByName).toHaveBeenCalledWith('Novo');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Novo',
        instructions: 'Fazer',
        model: 'gpt-4.1-mini',
        temperature: 1,
        status: 'active',
        trigger: null,
      }),
    );
    expect(result.name).toBe('Novo');
  });

  it('usa o modo loop por padrão e repassa o modo informado', async () => {
    const create = vi.fn(async (input: { name: string }) => makeAgent({ ...input }));
    const repo: AgentsRepository = {
      create: create as unknown as AgentsRepository['create'],
      findAll: vi.fn(),
      findById: vi.fn(),
      findByName: vi.fn(async () => null),
      update: vi.fn(),
      delete: vi.fn(),
    };
    const useCase = new CreateAgentUseCase(repo, noTools);

    await useCase.execute({ name: 'A', instructions: 'i' });
    await useCase.execute({ name: 'B', instructions: 'i', executionMode: 'single_shot' });

    expect(create).toHaveBeenNthCalledWith(1, expect.objectContaining({ executionMode: 'loop' }));
    expect(create).toHaveBeenNthCalledWith(2, expect.objectContaining({ executionMode: 'single_shot' }));
  });

  it('repassa a temperatura informada em vez do padrão', async () => {
    const create = vi.fn(async (input: { name: string }) => makeAgent({ ...input }));
    const repo: AgentsRepository = {
      create: create as unknown as AgentsRepository['create'],
      findAll: vi.fn(),
      findById: vi.fn(),
      findByName: vi.fn(async () => null),
      update: vi.fn(),
      delete: vi.fn(),
    };

    await new CreateAgentUseCase(repo, noTools).execute({ name: 'Quente', instructions: 'i', temperature: 1.8 });

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ temperature: 1.8 }));
  });

  it('lança conflito quando nome já existe', async () => {
    const create = vi.fn();
    const repo: AgentsRepository = {
      create: create as unknown as AgentsRepository['create'],
      findAll: vi.fn(),
      findById: vi.fn(),
      findByName: vi.fn(async () => makeAgent({ name: 'Novo' })),
      update: vi.fn(),
      delete: vi.fn(),
    };

    const useCase = new CreateAgentUseCase(repo, noTools);

    await expect(useCase.execute({ name: 'Novo', instructions: 'x' })).rejects.toBeInstanceOf(
      AgentNameConflictError,
    );
    expect(create).not.toHaveBeenCalled();
  });

  describe('allowedTools', () => {
    function setup() {
      const create = vi.fn(async (input: { name: string }) => makeAgent({ ...input }));
      const repo: AgentsRepository = {
        create: create as unknown as AgentsRepository['create'],
        findAll: vi.fn(),
        findById: vi.fn(),
        findByName: vi.fn(async () => null),
        update: vi.fn(),
        delete: vi.fn(),
      };
      const registry: ToolRegistry = { list: () => [{ id: 'get_temperature', description: 'd', inputSchema: z.object({}), execute: async () => ({}) }] };
      return { create, useCase: new CreateAgentUseCase(repo, registry) };
    }

    it('grava lista vazia quando não informada', async () => {
      const { useCase, create } = setup();

      await useCase.execute({ name: 'A', instructions: 'i' });

      expect(create).toHaveBeenCalledWith(expect.objectContaining({ allowedTools: [] }));
    });

    it('grava as tools informadas sem repetição', async () => {
      const { useCase, create } = setup();

      await useCase.execute({ name: 'A', instructions: 'i', allowedTools: ['get_temperature', 'get_temperature'] });

      expect(create).toHaveBeenCalledWith(expect.objectContaining({ allowedTools: ['get_temperature'] }));
    });

    it('recusa tool desconhecida e não grava', async () => {
      const { useCase, create } = setup();

      await expect(useCase.execute({ name: 'A', instructions: 'i', allowedTools: ['inexistente'] })).rejects.toBeInstanceOf(
        AgentValidationError,
      );
      expect(create).not.toHaveBeenCalled();
    });
  });
});
