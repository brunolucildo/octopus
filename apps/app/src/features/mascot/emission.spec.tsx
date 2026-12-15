import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgent, deleteAgent } from "@/features/agents/api";
import { useCreateAgent, useDeleteAgent } from "@/features/agents/hooks";
import { runAgent } from "@/features/runs/api";
import { useRunAgent } from "@/features/runs/hooks";
import type { RunDetail } from "@/features/runs/types";
import { subscribeMascotEvents, type MascotEventName } from "./events";

vi.mock("@/features/agents/api");
vi.mock("@/features/runs/api");

const AGENT_ID = "00000000-0000-4000-8000-000000000001";

function makeRun(status: RunDetail["status"]): RunDetail {
  return {
    id: "run-1",
    agentId: AGENT_ID,
    origin: "manual",
    triggeredByRunId: null,
    status,
    input: "oi",
    output: status === "completed" ? "olá" : null,
    error: status === "failed" ? "Falhou." : null,
    durationMs: 120,
    model: "gpt-4.1-mini",
    temperature: 1,
    startedAt: "2026-12-09T10:00:00.000Z",
    goal: "oi",
    iterations: 0,
    stopReason: status === "completed" ? "goal_achieved" : "error",
    requiresApproval: false,
    usageTotal: { inputTokens: 0, outputTokens: 0, estimated: false },
    guardrailEvents: [],
    steps: [],
  };
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("eventos do mascote nos fluxos do app", () => {
  let seen: MascotEventName[];
  let unsubscribe: () => void;

  beforeEach(() => {
    seen = [];
    unsubscribe = subscribeMascotEvents((name) => seen.push(name));
  });

  afterEach(() => {
    unsubscribe();
    vi.resetAllMocks();
  });

  it("rodar agente: início e depois concluído", async () => {
    vi.mocked(runAgent).mockResolvedValue(makeRun("completed"));
    const { result } = renderHook(() => useRunAgent(AGENT_ID), { wrapper });
    act(() => result.current.mutate("oi"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(seen).toEqual(["run-started", "run-completed"]);
  });

  it("rodar agente: run que a API devolve com status failed vira run-failed", async () => {
    vi.mocked(runAgent).mockResolvedValue(makeRun("failed"));
    const { result } = renderHook(() => useRunAgent(AGENT_ID), { wrapper });
    act(() => result.current.mutate("oi"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(seen).toEqual(["run-started", "run-failed"]);
  });

  it("rodar agente: erro da requisição vira run-failed", async () => {
    vi.mocked(runAgent).mockRejectedValue(new Error("rede"));
    const { result } = renderHook(() => useRunAgent(AGENT_ID), { wrapper });
    act(() => result.current.mutate("oi"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(seen).toEqual(["run-started", "run-failed"]);
  });

  it("criar agente com sucesso emite agent-created; com erro não emite nada", async () => {
    vi.mocked(createAgent).mockRejectedValueOnce(new Error("409"));
    const { result } = renderHook(() => useCreateAgent(), { wrapper });
    act(() => result.current.mutate({ name: "x", instructions: "y" } as never));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(seen).toEqual([]);

    vi.mocked(createAgent).mockResolvedValueOnce({ id: AGENT_ID } as never);
    act(() => result.current.mutate({ name: "x", instructions: "y" } as never));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(seen).toEqual(["agent-created"]);
  });

  it("remover agente emite agent-removed", async () => {
    vi.mocked(deleteAgent).mockResolvedValue(undefined);
    const { result } = renderHook(() => useDeleteAgent(), { wrapper });
    act(() => result.current.mutate(AGENT_ID));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(seen).toEqual(["agent-removed"]);
  });
});
