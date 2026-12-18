import { Inject, Injectable } from '@nestjs/common';
import type { Agent } from '../../domain/agent.js';
import type { RunOrigin, RunStatus, StopReason } from '../../domain/run.js';
import { reasoningOf, visualizationStateOf, type VisualizationState } from '../../domain/visualization.js';
import { AGENTS_REPOSITORY, type AgentsRepository } from '../ports/agents.repository.js';
import { LATEST_RUNS_READER, type LatestRunsReader } from '../ports/latest-runs-reader.js';
import { RunTelemetryHub } from '../run-telemetry-hub.js';

export type VisualizationLastRun = {
  runId: string;
  status: RunStatus;
  startedAt: Date;
  durationMs: number;
  stopReason: StopReason | null;
  origin: RunOrigin;
};

/** Um agente na cena: o cadastro que o painel mostra, o estado agora e o último run conhecido. */
export type VisualizationAgent = {
  agent: Pick<Agent, 'id' | 'name' | 'description' | 'status' | 'model' | 'trigger' | 'allowedTools'>;
  state: VisualizationState;
  /** Run rodando agora neste processo (ainda não gravado); `null` sem run vivo. */
  liveRunId: string | null;
  lastRun: VisualizationLastRun | null;
  /** Texto do passo mais recente (já redigido e cortado); `null` sem passo. */
  lastReasoning: string | null;
};

/**
 * Estado base da visualização (spec 0018, R3): carga inicial e reconciliação depois de reconectar o WebSocket.
 * Junta o cadastro, o último run gravado de cada agente e os runs vivos que a telemetria conhece.
 */
@Injectable()
export class GetVisualizationStateUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY) private readonly agents: AgentsRepository,
    @Inject(LATEST_RUNS_READER) private readonly latestRuns: LatestRunsReader,
    private readonly hub: RunTelemetryHub,
  ) {}

  async execute(): Promise<VisualizationAgent[]> {
    const [agents, latest] = await Promise.all([this.agents.findAll(), this.latestRuns.findLatestPerAgent()]);
    const byAgent = new Map(latest.map((entry) => [entry.run.agentId, entry]));

    return agents.map((agent) => {
      const entry = byAgent.get(agent.id) ?? null;
      const live = this.hub.liveRunOf(agent.id);
      const lastRun: VisualizationLastRun | null =
        entry === null
          ? null
          : {
              runId: entry.run.id,
              status: entry.run.status,
              startedAt: entry.run.startedAt,
              durationMs: entry.run.durationMs,
              stopReason: entry.run.stopReason,
              origin: entry.run.origin,
            };
      // Run vivo sem passo ainda: o texto do run anterior não descreve o que o agente faz agora.
      const lastReasoning =
        live !== null ? live.reasoning : entry?.lastStep ? reasoningOf(entry.lastStep) : null;

      return {
        agent: {
          id: agent.id,
          name: agent.name,
          description: agent.description,
          status: agent.status,
          model: agent.model,
          trigger: agent.trigger,
          allowedTools: agent.allowedTools,
        },
        state: visualizationStateOf(agent, entry?.run ?? null, live),
        liveRunId: live?.runId ?? null,
        lastRun,
        lastReasoning,
      };
    });
  }
}
