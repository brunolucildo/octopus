import type { Agent, CreateAgentInput, UpdateAgentInput } from '../../domain/agent.js';

export interface AgentsRepository {
  create(input: Required<Pick<CreateAgentInput, 'name' | 'instructions'>> & CreateAgentInput): Promise<Agent>;
  findAll(): Promise<Agent[]>;
  findById(id: string): Promise<Agent | null>;
  findByName(name: string): Promise<Agent | null>;
  update(id: string, input: UpdateAgentInput): Promise<Agent | null>;
  delete(id: string): Promise<boolean>;
}

export const AGENTS_REPOSITORY = Symbol('AGENTS_REPOSITORY');
