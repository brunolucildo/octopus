import { Inject, Injectable } from '@nestjs/common';
import {
  AgentInactiveError,
  AgentMissingDefaultPromptError,
  AgentNotFoundError,
  AgentValidationError,
} from '../../domain/errors.js';
import type { Run } from '../../domain/run.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import { RunExecutor } from '../run-executor.js';

@Injectable()
export class RunAgentUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    private readonly executor: RunExecutor,
  ) {}

  /**
   * Agentes cron rodam com o prompt padrão cadastrado (sem `rawInput`); os demais exigem `rawInput`.
   * Se o agente tem trigger `agent` e o run termina `completed`, o destino roda em segundo plano
   * e a resposta daqui não espera por ele. Agente com aprovação responde com o run `awaiting_approval`
   * assim que o loop pede tools, sem executar nada (spec 0013).
   */
  async execute(agentId: string, rawInput?: string, userId: string | null = null): Promise<Run> {
    const agent = await this.agentsRepository.findById(agentId);
    if (!agent) throw new AgentNotFoundError(agentId);
    if (agent.status !== 'active') throw new AgentInactiveError();

    const input = this.resolveInput(agent.trigger?.type === 'cron', agent.defaultPrompt, rawInput);
    return this.executor.start(agent, input, { origin: 'manual', triggeredByRunId: null }, 0, userId);
  }

  /** Espera os encadeamentos em andamento terminarem (testes e encerramento ordenado). */
  waitForChains(): Promise<void> {
    return this.executor.waitForChains();
  }

  private resolveInput(isCron: boolean, defaultPrompt: string | null, rawInput: string | undefined): string {
    if (isCron) {
      if (rawInput !== undefined) {
        throw new AgentValidationError(['input: Agentes com trigger cron usam o prompt padrão; não envie entrada.']);
      }
      const prompt = defaultPrompt?.trim();
      if (!prompt) throw new AgentMissingDefaultPromptError();
      return prompt;
    }

    const input = rawInput?.trim();
    if (!input) throw new AgentValidationError(['input: Entrada é obrigatória.']);
    return input;
  }
}
