import { Inject, Injectable } from '@nestjs/common';
import type { Agent, UpdateAgentInput } from '../../domain/agent.js';
import { AgentNameConflictError, AgentNotFoundError, AgentValidationError } from '../../domain/errors.js';
import { normalizeDescription, normalizeInstructions, normalizeModel, normalizeName } from '../../domain/normalize.js';
import { normalizeAllowedTools } from '../normalize-allowed-tools.js';
import { assertValidAgentTrigger } from '../validate-agent-trigger.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import { TOOL_REGISTRY } from '../ports/tool-registry.js';
import type { ToolRegistry } from '../ports/tool-registry.js';

@Injectable()
export class UpdateAgentUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    @Inject(TOOL_REGISTRY)
    private readonly toolRegistry: ToolRegistry,
  ) {}

  async execute(id: string, input: UpdateAgentInput): Promise<Agent> {
    const existing = await this.agentsRepository.findById(id);
    if (!existing) {
      throw new AgentNotFoundError(id);
    }

    const nextName = input.name !== undefined ? normalizeName(input.name) : undefined;
    if (nextName !== undefined && nextName !== existing.name) {
      const conflict = await this.agentsRepository.findByName(nextName);
      if (conflict && conflict.id !== id) {
        throw new AgentNameConflictError(nextName);
      }
    }

    // Cron precisa de prompt padrão. Só confere quando a edição mexe no trigger ou no prompt,
    // para não travar a edição de outros campos de um agente antigo sem prompt.
    const nextDefaultPrompt =
      input.defaultPrompt !== undefined ? input.defaultPrompt?.trim() || null : existing.defaultPrompt;
    const nextTrigger = input.trigger !== undefined ? input.trigger : existing.trigger;
    if (
      (input.trigger !== undefined || input.defaultPrompt !== undefined) &&
      nextTrigger?.type === 'cron' &&
      nextDefaultPrompt === null
    ) {
      throw new AgentValidationError(['defaultPrompt: Prompt padrão é obrigatório quando o trigger é cron.']);
    }

    const nextAllowedTools =
      input.allowedTools !== undefined ? normalizeAllowedTools(input.allowedTools, this.toolRegistry) : undefined;

    // Só confere o destino quando a edição envia o trigger: renomear um agente cujo destino ficou inativo não trava.
    if (input.trigger !== undefined) {
      await assertValidAgentTrigger(input.trigger, id, this.agentsRepository);
    }

    const updated = await this.agentsRepository.update(id, {
      ...(nextName !== undefined ? { name: nextName } : {}),
      ...(input.description !== undefined
        ? { description: normalizeDescription(input.description) ?? null }
        : {}),
      ...(input.instructions !== undefined
        ? { instructions: normalizeInstructions(input.instructions) }
        : {}),
      ...(input.model !== undefined ? { model: normalizeModel(input.model) } : {}),
      ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
      ...(input.executionMode !== undefined ? { executionMode: input.executionMode } : {}),
      ...(input.defaultPrompt !== undefined ? { defaultPrompt: nextDefaultPrompt } : {}),
      ...(nextAllowedTools !== undefined ? { allowedTools: nextAllowedTools } : {}),
      ...(input.requiresApproval !== undefined ? { requiresApproval: input.requiresApproval } : {}),
      ...(input.guardrails !== undefined ? { guardrails: input.guardrails } : {}),
      ...(input.trigger !== undefined ? { trigger: input.trigger } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    });

    if (!updated) {
      throw new AgentNotFoundError(id);
    }

    return updated;
  }
}
