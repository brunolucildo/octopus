import { Inject, Injectable } from '@nestjs/common';
import { AgentNotFoundError } from '../../domain/errors.js';
import { MAX_MEMORIES_PER_AGENT, type Memory } from '../../domain/memory.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import { MEMORIES_REPOSITORY } from '../ports/memories.repository.js';
import type { MemoriesRepository } from '../ports/memories.repository.js';

@Injectable()
export class ListAgentMemoriesUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    @Inject(MEMORIES_REPOSITORY)
    private readonly memoriesRepository: MemoriesRepository,
  ) {}

  /** Memórias do agente, da mais recentemente atualizada para a mais antiga (vale também para agente inativo). */
  async execute(agentId: string): Promise<Memory[]> {
    const agent = await this.agentsRepository.findById(agentId);
    if (!agent) throw new AgentNotFoundError(agentId);
    return this.memoriesRepository.findByAgent(agentId, MAX_MEMORIES_PER_AGENT);
  }
}
