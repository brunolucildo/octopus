import { describe, expect, it } from "vitest";
import { applyEvent, fromState, type SceneAgent } from "./reducer";
import type { TelemetryEvent, VisualizationAgent } from "./types";

const base = (id: string, overrides: Partial<VisualizationAgent> = {}): VisualizationAgent => ({
  id,
  name: `Agente ${id}`,
  description: null,
  status: "active",
  model: "gpt-4.1-mini",
  trigger: null,
  allowedTools: [],
  state: "idle",
  liveRunId: null,
  lastRun: null,
  lastReasoning: null,
  ...overrides,
});

const at = "2026-12-17T12:00:00.000Z";
const later = "2026-12-17T12:00:05.000Z";

function run(agents: SceneAgent[], ...events: TelemetryEvent[]) {
  return events.reduce(applyEvent, agents);
}

describe("applyEvent (spec 0018)", () => {
  it("leva o agente por started → step → completed e monta o resumo do último run", () => {
    const agents = fromState([base("a", { lastReasoning: "do run anterior" })]);

    const started = run(agents, {
      agentId: "a",
      runId: "r1",
      type: "run.started",
      occurredAt: at,
      payload: { origin: "github", resumed: false },
    });
    expect(started[0]).toMatchObject({ state: "running", liveRunId: "r1", lastReasoning: null });

    const stepped = run(started, {
      agentId: "a",
      runId: "r1",
      type: "run.step",
      occurredAt: at,
      payload: { iteration: 1, decision: "tool_calls", reasoning: "Vou buscar.", toolIds: ["x"] },
    });
    expect(stepped[0]).toMatchObject({ state: "running", lastReasoning: "Vou buscar." });

    const done = run(stepped, {
      agentId: "a",
      runId: "r1",
      type: "run.completed",
      occurredAt: later,
      payload: { durationMs: 1200, iterations: 1, stopReason: "goal_achieved" },
    });
    expect(done[0]).toMatchObject({
      state: "completed",
      liveRunId: null,
      lastReasoning: "Vou buscar.",
      lastRun: { runId: "r1", status: "completed", startedAt: at, durationMs: 1200, stopReason: "goal_achieved", origin: "github" },
    });
  });

  it("pausa na aprovação e, retomado, guarda o início e a origem originais", () => {
    const paused = run(
      fromState([base("a")]),
      { agentId: "a", runId: "r1", type: "run.started", occurredAt: at, payload: { origin: "manual", resumed: false } },
      { agentId: "a", runId: "r1", type: "run.awaiting_approval", occurredAt: at, payload: { iteration: 1, toolIds: ["x"] } },
    );
    expect(paused[0]).toMatchObject({ state: "awaiting_approval", lastRun: { status: "awaiting_approval", startedAt: at } });

    const resumed = run(
      paused,
      { agentId: "a", runId: "r1", type: "run.started", occurredAt: later, payload: { origin: "manual", resumed: true } },
      { agentId: "a", runId: "r1", type: "run.failed", occurredAt: later, payload: { durationMs: 10, iterations: 1, stopReason: "rejected" } },
    );
    expect(resumed[0]).toMatchObject({ state: "failed", lastRun: { status: "failed", startedAt: at, stopReason: "rejected" } });
  });

  it("só o agente do evento muda; agente desconhecido é ignorado", () => {
    const agents = fromState([base("a"), base("b", { state: "inactive", status: "inactive" })]);

    const next = run(
      agents,
      { agentId: "a", runId: "r1", type: "run.started", occurredAt: at, payload: { origin: "manual", resumed: false } },
      { agentId: "zz", runId: "r9", type: "run.started", occurredAt: at, payload: { origin: "manual", resumed: false } },
    );

    expect(next.map((agent) => agent.state)).toEqual(["running", "inactive"]);
    expect(next[1]).toBe(agents[1]);
  });

  it("o fim de um run antigo não tira do ar o run mais novo do mesmo agente", () => {
    const next = run(
      fromState([base("a")]),
      { agentId: "a", runId: "r1", type: "run.started", occurredAt: at, payload: { origin: "manual", resumed: false } },
      { agentId: "a", runId: "r2", type: "run.started", occurredAt: later, payload: { origin: "manual", resumed: false } },
      { agentId: "a", runId: "r1", type: "run.completed", occurredAt: later, payload: { durationMs: 5, iterations: 1, stopReason: "goal_achieved" } },
    );
    expect(next[0]).toMatchObject({ state: "running", liveRunId: "r2", lastRun: { runId: "r1" } });
  });

  it("estado base com run vivo vira um run em andamento na cena", () => {
    const [agent] = fromState([
      base("a", {
        state: "running",
        liveRunId: "r1",
        lastRun: { runId: "r0", status: "completed", startedAt: at, durationMs: 1, stopReason: "goal_achieved", origin: "manual" },
      }),
    ]);
    expect(agent?.live).toMatchObject({ runId: "r1" });
  });
});
