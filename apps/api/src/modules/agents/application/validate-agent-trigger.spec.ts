import type { Agent, AgentTrigger } from '../domain/agent.js';
import { AgentValidationError } from '../domain/errors.js';
import { assertValidAgentTrigger } from './validate-agent-trigger.js';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const chainTo = (n: number): AgentTrigger => ({ type: 'agent', config: { agentId: id(n) } });

function makeAgent(n: number, overrides: Partial<Agent> = {}): Agent {
  return {
    id: id(n),
    name: `Agente ${n}`,
    description: null,
    instructions: 'i',
    model: 'gpt-4.1-mini',
    temperature: 1,
    executionMode: 'loop',
    defaultPrompt: null,
    allowedTools: [],
    requiresApproval: false,
    guardrails: { judge: false, pii: 'flag' },
    trigger: null,
    status: 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function repo(agents: Agent[]) {
  return { findById: async (agentId: string) => agents.find((agent) => agent.id === agentId) ?? null };
}

const messageOf = async (promise: Promise<void>) => (await promise.catch((e: unknown) => e)) as AgentValidationError;

describe('assertValidAgentTrigger', () => {
  it.each([
    ['sem trigger', null],
    ['trigger indefinido', undefined],
    ['webhook', { type: 'webhook', config: { endpoint: 'https://x.test' } } as AgentTrigger],
    ['cron', { type: 'cron', config: { schedule: '0 9 * * *' } } as AgentTrigger],
  ])('não valida nada para %s', async (_caso, trigger) => {
    await expect(assertValidAgentTrigger(trigger, id(1), repo([]))).resolves.toBeUndefined();
  });

  it('aceita destino ativo, existente e sem ciclo', async () => {
    await expect(assertValidAgentTrigger(chainTo(2), id(1), repo([makeAgent(1), makeAgent(2)]))).resolves.toBeUndefined();
    await expect(assertValidAgentTrigger(chainTo(2), null, repo([makeAgent(2)]))).resolves.toBeUndefined();
  });

  it('recusa o próprio agente no caminho trigger.config.agentId', async () => {
    const error = await messageOf(assertValidAgentTrigger(chainTo(1), id(1), repo([makeAgent(1)])));

    expect(error).toBeInstanceOf(AgentValidationError);
    expect(error.details).toEqual(['trigger.config.agentId: Agente de destino não pode ser o próprio agente.']);
  });

  it.each([
    ['inexistente', []],
    ['inativo', [makeAgent(2, { status: 'inactive' })]],
  ])('recusa destino %s', async (_caso, others) => {
    const error = await messageOf(assertValidAgentTrigger(chainTo(2), id(1), repo([makeAgent(1), ...others])));

    expect(error.details).toEqual(['trigger.config.agentId: Agente de destino não encontrado ou inativo.']);
  });

  it('recusa ciclo direto (A → B → A)', async () => {
    const error = await messageOf(assertValidAgentTrigger(chainTo(2), id(1), repo([makeAgent(1), makeAgent(2, { trigger: chainTo(1) })])));

    expect(error.details).toEqual(['trigger.config.agentId: O encadeamento formaria um ciclo.']);
  });

  it('recusa ciclo por cadeia (A → B → C → A)', async () => {
    const agents = [makeAgent(1), makeAgent(2, { trigger: chainTo(3) }), makeAgent(3, { trigger: chainTo(1) })];

    const error = await messageOf(assertValidAgentTrigger(chainTo(2), id(1), repo(agents)));

    expect(error.details[0]).toContain('ciclo');
  });

  it('aceita cadeia longa sem ciclo e ignora ciclo preexistente que não passa pelo agente', async () => {
    const longChain = [makeAgent(1), makeAgent(2, { trigger: chainTo(3) }), makeAgent(3, { trigger: chainTo(4) }), makeAgent(4)];
    await expect(assertValidAgentTrigger(chainTo(2), id(1), repo(longChain))).resolves.toBeUndefined();

    const loopElsewhere = [makeAgent(1), makeAgent(2, { trigger: chainTo(3) }), makeAgent(3, { trigger: chainTo(2) })];
    await expect(assertValidAgentTrigger(chainTo(2), id(1), repo(loopElsewhere))).resolves.toBeUndefined();
  });

  it('para de seguir a cadeia quando um destino intermediário foi removido', async () => {
    const agents = [makeAgent(1), makeAgent(2, { trigger: chainTo(9) })];

    await expect(assertValidAgentTrigger(chainTo(2), id(1), repo(agents))).resolves.toBeUndefined();
  });
});
