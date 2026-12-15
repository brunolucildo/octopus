import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../../../db/database.js';
import { agents, type AgentRow } from '../../../db/schema.js';
import type { AgentsRepository } from '../application/ports/agents.repository.js';
import {
  DEFAULT_AGENT_GUARDRAILS,
  DEFAULT_AGENT_MODEL,
  DEFAULT_AGENT_TEMPERATURE,
  DEFAULT_EXECUTION_MODE,
  DEFAULT_REQUIRES_APPROVAL,
  type Agent, type CreateAgentInput,
  type UpdateAgentInput,
} from '../domain/agent.js';
import { AgentNameConflictError } from '../domain/errors.js';

function toDomain(row: AgentRow): Agent {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    instructions: row.instructions,
    model: row.model,
    temperature: row.temperature,
    executionMode: row.executionMode,
    defaultPrompt: row.defaultPrompt ?? null,
    allowedTools: row.allowedTools,
    requiresApproval: row.requiresApproval,
    guardrails: row.guardrails,
    trigger: row.trigger ?? null,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

@Injectable()
export class DrizzleAgentsRepository implements AgentsRepository {
  constructor(
    @InjectDrizzle()
    private readonly db: Database,
  ) {}

  async create(input: Required<Pick<CreateAgentInput, 'name' | 'instructions'>> & CreateAgentInput): Promise<Agent> {
    try {
      const [created] = await this.db
        .insert(agents)
        .values({
          name: input.name,
          description: input.description ?? null,
          instructions: input.instructions,
          model: input.model ?? DEFAULT_AGENT_MODEL,
          temperature: input.temperature ?? DEFAULT_AGENT_TEMPERATURE,
          executionMode: input.executionMode ?? DEFAULT_EXECUTION_MODE,
          defaultPrompt: input.defaultPrompt ?? null,
          allowedTools: input.allowedTools ?? [],
          requiresApproval: input.requiresApproval ?? DEFAULT_REQUIRES_APPROVAL,
          guardrails: { ...DEFAULT_AGENT_GUARDRAILS, ...input.guardrails },
          trigger: input.trigger ?? null,
          status: input.status ?? 'active',
        })
        .returning();

      return toDomain(created);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AgentNameConflictError(input.name);
      }
      throw error;
    }
  }

  async findAll(): Promise<Agent[]> {
    const rows = await this.db.select().from(agents);
    return rows.map(toDomain);
  }

  async findById(id: string): Promise<Agent | null> {
    const [row] = await this.db.select().from(agents).where(eq(agents.id, id));
    return row ? toDomain(row) : null;
  }

  async findByName(name: string): Promise<Agent | null> {
    const [row] = await this.db.select().from(agents).where(eq(agents.name, name));
    return row ? toDomain(row) : null;
  }

  async update(id: string, input: UpdateAgentInput): Promise<Agent | null> {
    const { guardrails, ...fields } = input;
    try {
      const [updated] = await this.db
        .update(agents)
        .set({
          ...fields,
          // Mescla no banco: `PATCH` com só um dos campos preserva o outro.
          ...(guardrails !== undefined
            ? { guardrails: sql`${agents.guardrails} || ${JSON.stringify(guardrails)}::jsonb` }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(agents.id, id))
        .returning();

      return updated ? toDomain(updated) : null;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AgentNameConflictError(input.name ?? '');
      }
      throw error;
    }
  }

  async delete(id: string): Promise<boolean> {
    const deleted = await this.db
      .delete(agents)
      .where(eq(agents.id, id))
      .returning({ id: agents.id });

    return deleted.length > 0;
  }
}
