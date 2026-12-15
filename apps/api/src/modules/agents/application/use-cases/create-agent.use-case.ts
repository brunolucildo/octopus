import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_AGENT_GUARDRAILS,
  DEFAULT_AGENT_MODEL,
  DEFAULT_AGENT_TEMPERATURE,
  DEFAULT_EXECUTION_MODE,
  DEFAULT_REQUIRES_APPROVAL,
  type Agent,
  type CreateAgentInput,
} from '../../domain/agent.js';
import { AgentNameConflictError } from '../../domain/errors.js';
import { normalizeDescription, normalizeInstructions, normalizeModel, normalizeName } from '../../domain/normalize.js';
import { normalizeAllowedTools } from '../normalize-allowed-tools.js';
import { assertValidAgentTrigger } from '../validate-agent-trigger.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import { TOOL_REGISTRY } from '../ports/tool-registry.js';
import type { ToolRegistry } from '../ports/tool-registry.js';

@Injectable()
export class CreateAgentUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    @Inject(TOOL_REGISTRY)
    private readonly toolRegistry: ToolRegistry,
  ) {}

  async execute(input: CreateAgentInput): Promise<Agent> {
    const name = normalizeName(input.name);
    const existing = await this.agentsRepository.findByName(name);
    if (existing) {
      throw new AgentNameConflictError(name);
    }

    const allowedTools = normalizeAllowedTools(input.allowedTools ?? [], this.toolRegistry);
    await assertValidAgentTrigger(input.trigger, null, this.agentsRepository);

    return this.agentsRepository.create({
      name,
      description: normalizeDescription(input.description) ?? null,
      instructions: normalizeInstructions(input.instructions),
      model: normalizeModel(input.model ?? DEFAULT_AGENT_MODEL),
      temperature: input.temperature ?? DEFAULT_AGENT_TEMPERATURE,
      executionMode: input.executionMode ?? DEFAULT_EXECUTION_MODE,
      defaultPrompt: input.defaultPrompt?.trim() || null,
      allowedTools,
      requiresApproval: input.requiresApproval ?? DEFAULT_REQUIRES_APPROVAL,
      guardrails: { ...DEFAULT_AGENT_GUARDRAILS, ...input.guardrails },
      trigger: input.trigger ?? null,
      status: input.status ?? 'active',
    });
  }
}
