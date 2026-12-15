import type { AgentsRepository } from './../../src/modules/agents/application/ports/agents.repository.js';
import { DEFAULT_AGENT_GUARDRAILS, type Agent, type CreateAgentInput, type UpdateAgentInput } from './../../src/modules/agents/domain/agent.js';
import { AgentNameConflictError } from './../../src/modules/agents/domain/errors.js';

export class InMemoryAgentsRepository implements AgentsRepository {
  private items: Agent[] = [];
  private seq = 0;

  private now() {
    return new Date('2026-12-09T12:00:00.000Z');
  }

  async create(input: Required<Pick<CreateAgentInput, 'name' | 'instructions'>> & CreateAgentInput): Promise<Agent> {
    if (this.items.some((a) => a.name === input.name)) {
      throw new AgentNameConflictError(input.name);
    }
    this.seq += 1;
    const now = this.now();
    const agent: Agent = {
      id: `00000000-0000-4000-8000-00000000000${this.seq}`,
      name: input.name,
      description: input.description ?? null,
      instructions: input.instructions,
      model: input.model ?? 'gpt-4.1-mini',
      temperature: input.temperature ?? 1,
      executionMode: input.executionMode ?? 'loop',
      defaultPrompt: input.defaultPrompt ?? null,
      allowedTools: input.allowedTools ?? [],
      requiresApproval: input.requiresApproval ?? false,
      guardrails: { ...DEFAULT_AGENT_GUARDRAILS, ...input.guardrails },
      trigger: input.trigger ?? null,
      status: input.status ?? 'active',
      createdAt: now,
      updatedAt: now,
    };
    this.items.push(agent);
    return agent;
  }

  async findAll(): Promise<Agent[]> {
    return [...this.items];
  }

  async findById(id: string): Promise<Agent | null> {
    return this.items.find((a) => a.id === id) ?? null;
  }

  async findByName(name: string): Promise<Agent | null> {
    return this.items.find((a) => a.name === name) ?? null;
  }

  async update(id: string, input: UpdateAgentInput): Promise<Agent | null> {
    const index = this.items.findIndex((a) => a.id === id);
    if (index === -1) return null;
    const current = this.items[index];
    if (input.name && this.items.some((a) => a.name === input.name && a.id !== id)) {
      throw new AgentNameConflictError(input.name);
    }
    const updated: Agent = {
      ...current,
      ...input,
      guardrails: input.guardrails ? { ...current.guardrails, ...input.guardrails } : current.guardrails,
      description: input.description !== undefined ? (input.description ?? null) : current.description,
      trigger: input.trigger !== undefined ? (input.trigger ?? null) : current.trigger,
      updatedAt: new Date('2026-12-09T13:00:00.000Z'),
    };
    this.items[index] = updated;
    return updated;
  }

  async delete(id: string): Promise<boolean> {
    const before = this.items.length;
    this.items = this.items.filter((a) => a.id !== id);
    return this.items.length < before;
  }
}
