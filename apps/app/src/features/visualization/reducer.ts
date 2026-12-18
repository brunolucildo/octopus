import type { TelemetryEvent, VisualizationAgent, VisualizationLastRun } from "./types";

/** O que a cena guarda do run vivo para montar o resumo quando ele pausar ou terminar. */
export type LiveRunInfo = { runId: string; origin: string; startedAt: string };

export type SceneAgent = VisualizationAgent & { live: LiveRunInfo | null };

export function fromState(agents: readonly VisualizationAgent[]): SceneAgent[] {
  return agents.map((agent) => ({
    ...agent,
    live:
      agent.liveRunId === null
        ? null
        : {
            runId: agent.liveRunId,
            origin: agent.lastRun?.runId === agent.liveRunId ? agent.lastRun.origin : "manual",
            startedAt:
              agent.lastRun?.runId === agent.liveRunId ? agent.lastRun.startedAt : new Date().toISOString(),
          },
  }));
}

function summary(
  agent: SceneAgent,
  event: TelemetryEvent,
  status: VisualizationLastRun["status"],
  rest: Pick<VisualizationLastRun, "durationMs" | "stopReason">,
): VisualizationLastRun {
  const sameRun = agent.lastRun?.runId === event.runId ? agent.lastRun : null;
  const live = agent.live?.runId === event.runId ? agent.live : null;
  return {
    runId: event.runId,
    status,
    // Run retomado começou antes do `run.started` da retomada: o início gravado vence.
    startedAt: sameRun?.startedAt ?? live?.startedAt ?? event.occurredAt,
    origin: sameRun?.origin ?? live?.origin ?? "manual",
    ...rest,
  };
}

/**
 * Aplica um evento de telemetria ao agente do `agentId` (R9). Agente que a cena não carregou é ignorado:
 * cadastro novo só aparece ao recarregar (R19).
 */
export function applyEvent(agents: readonly SceneAgent[], event: TelemetryEvent): SceneAgent[] {
  const index = agents.findIndex((agent) => agent.id === event.agentId);
  const agent = agents[index];
  if (agent === undefined) return agents as SceneAgent[];

  const next = { ...agent };
  switch (event.type) {
    case "run.started": {
      const resumedSame = event.payload.resumed && agent.lastRun?.runId === event.runId;
      next.state = "running";
      next.liveRunId = event.runId;
      next.live = {
        runId: event.runId,
        origin: resumedSame && agent.lastRun ? agent.lastRun.origin : event.payload.origin,
        startedAt: resumedSame && agent.lastRun ? agent.lastRun.startedAt : event.occurredAt,
      };
      // Run novo: o texto do run anterior não descreve o que o agente faz agora.
      if (!event.payload.resumed) next.lastReasoning = null;
      break;
    }
    case "run.step":
      next.state = "running";
      next.liveRunId = event.runId;
      next.live = agent.live?.runId === event.runId ? agent.live : { runId: event.runId, origin: "manual", startedAt: event.occurredAt };
      next.lastReasoning = event.payload.reasoning;
      break;
    case "run.awaiting_approval":
      next.state = "awaiting_approval";
      next.lastRun = summary(agent, event, "awaiting_approval", {
        durationMs: agent.lastRun?.runId === event.runId ? agent.lastRun.durationMs : 0,
        stopReason: null,
      });
      next.liveRunId = null;
      next.live = null;
      break;
    case "run.completed":
    case "run.failed": {
      const status = event.type === "run.completed" ? "completed" : "failed";
      // Outro run do mesmo agente ainda vivo continua mandando no estado.
      const otherLive = agent.live !== null && agent.live.runId !== event.runId;
      next.lastRun = summary(agent, event, status, {
        durationMs: event.payload.durationMs,
        stopReason: event.payload.stopReason,
      });
      if (!otherLive) {
        next.state = status;
        next.liveRunId = null;
        next.live = null;
      }
      break;
    }
  }

  const copy = agents.slice();
  copy[index] = next;
  return copy;
}
