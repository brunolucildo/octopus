import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VisualizationAgent } from "@/features/visualization/types";
import { VisualizationPage } from "./visualization-page";

vi.mock("@/features/auth/components/user-menu", () => ({ UserMenu: () => null }));

class FakeSocket extends EventTarget {
  static all: FakeSocket[] = [];
  closed = false;
  constructor(readonly url: string) {
    super();
    FakeSocket.all.push(this);
  }
  open() {
    act(() => {
      this.dispatchEvent(new Event("open"));
    });
  }
  send(event: unknown) {
    act(() => {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(event) }));
    });
  }
  drop(code = 1006) {
    act(() => {
      this.dispatchEvent(new CloseEvent("close", { code }));
    });
  }
  close() {
    this.closed = true;
  }
}

const agent = (id: string, overrides: Partial<VisualizationAgent> = {}): VisualizationAgent => ({
  id,
  name: `Agente ${id}`,
  description: "Faz coisas",
  status: "active",
  model: "gpt-4.1-mini",
  trigger: { type: "cron", config: { schedule: "0 9 * * *" } },
  allowedTools: ["get_temperature"],
  state: "idle",
  liveRunId: null,
  lastRun: null,
  lastReasoning: null,
  ...overrides,
});

const at = "2026-12-17T12:00:00.000Z";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function installApi(responses: Array<() => Response>) {
  const fetchMock = vi.fn(async () => {
    const next = responses.length > 1 ? responses.shift() : responses[0];
    return next?.() ?? json({ agents: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <VisualizationPage />
    </QueryClientProvider>,
  );
}

describe("VisualizationPage (spec 0018)", () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.stubGlobal("WebSocket", FakeSocket);
    window.history.replaceState(null, "", "/visualization");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("mostra carregando e depois cada agente com nome, estado e reasoning (sem WebGL, em lista)", async () => {
    installApi([
      () =>
        json({
          agents: [
            agent("a", { lastReasoning: "Pensei nisso." }),
            agent("b", { status: "inactive", state: "inactive" }),
          ],
        }),
    ]);
    renderPage();

    expect(screen.getByText("Carregando os agentes…")).toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "Agentes" });
    expect(screen.getByText(/cena 3D não está disponível/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Voltar para a lista de agentes" }).length).toBeGreaterThan(0);

    const [first, second] = within(list).getAllByRole("button");
    expect(first).toHaveTextContent("Agente a");
    expect(first).toHaveTextContent("Ocioso");
    expect(first).toHaveTextContent("Pensei nisso.");
    expect(second).toHaveTextContent("Inativo");
    expect(second).toHaveTextContent("—");
  });

  it("estado vazio orienta a criar agentes", async () => {
    installApi([() => json({ agents: [] })]);
    renderPage();

    expect(await screen.findByText("Nenhum agente para mostrar")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir para Agentes" })).toHaveAttribute("href", "/agents");
  });

  it("erro ao carregar mostra Tentar novamente, que refaz a busca", async () => {
    // 5xx tenta uma vez a mais sozinho (como a lista de agentes) antes de mostrar o erro.
    const fetchMock = installApi([
      () => json({ message: "falhou", statusCode: 500 }, 500),
      () => json({ message: "falhou", statusCode: 500 }, 500),
      () => json({ agents: [agent("a")] }),
    ]);
    renderPage();

    await userEvent.click(await screen.findByRole("button", { name: "Tentar novamente" }, { timeout: 4000 }));

    expect(await screen.findByText("Agente a")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("eventos do WebSocket atualizam só o agente do evento, sem recarregar", async () => {
    installApi([() => json({ agents: [agent("a"), agent("b")] })]);
    renderPage();
    const list = await screen.findByRole("list", { name: "Agentes" });
    const socket = FakeSocket.all[0];
    expect(socket?.url).toMatch(/\/agents\/telemetry$/);

    socket?.send({ agentId: "a", runId: "r1", type: "run.started", occurredAt: at, payload: { origin: "manual", resumed: false } });
    socket?.send({
      agentId: "a",
      runId: "r1",
      type: "run.step",
      occurredAt: at,
      payload: { iteration: 1, decision: "tool_calls", reasoning: "Vou consultar o clima.", toolIds: [] },
    });

    const [first, second] = within(list).getAllByRole("button");
    expect(first).toHaveTextContent("Executando");
    expect(first).toHaveTextContent("Vou consultar o clima.");
    expect(second).toHaveTextContent("Ocioso");

    socket?.send({ agentId: "a", runId: "r1", type: "run.awaiting_approval", occurredAt: at, payload: { iteration: 1, toolIds: [] } });
    expect(first).toHaveTextContent("Aguardando aprovação");

    socket?.send({
      agentId: "a",
      runId: "r1",
      type: "run.failed",
      occurredAt: at,
      payload: { durationMs: 10, iterations: 1, stopReason: "rejected" },
    });
    expect(first).toHaveTextContent("Falhou");
  });

  it("indica a queda do WebSocket e, ao reconectar, recarrega o estado base", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = installApi([
      () => json({ agents: [agent("a")] }),
      () => json({ agents: [agent("a", { state: "completed", lastReasoning: "Feito." })] }),
    ]);
    renderPage();
    await screen.findByText("Agente a");
    FakeSocket.all[0]?.open();
    await waitFor(() => expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Ao vivo"));
    const before = fetchMock.mock.calls.length;

    FakeSocket.all[0]?.drop();
    expect(screen.getByText("Desconectado, reconectando…")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_500);
    });
    FakeSocket.all[1]?.open();

    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
    expect(await screen.findByText("Feito.")).toBeInTheDocument();
    expect(screen.getByText("Ao vivo")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("clicar no agente abre o painel read-only e o fechar devolve o foco", async () => {
    installApi([
      () =>
        json({
          agents: [
            agent("a", {
              state: "completed",
              lastReasoning: "Respondeu ao objetivo.",
              lastRun: { runId: "r1", status: "completed", startedAt: at, durationMs: 1500, stopReason: "goal_achieved", origin: "github" },
            }),
          ],
        }),
    ]);
    renderPage();
    const list = await screen.findByRole("list", { name: "Agentes" });
    const button = within(list).getByRole("button");

    await userEvent.click(button);

    const panel = await screen.findByRole("dialog", { name: "Agente a" });
    expect(panel).toHaveTextContent("Faz coisas");
    expect(panel).toHaveTextContent("Ativo");
    expect(panel).toHaveTextContent("gpt-4.1-mini");
    expect(panel).toHaveTextContent("Cron");
    expect(panel).toHaveTextContent("get_temperature");
    expect(panel).toHaveTextContent("Respondeu ao objetivo.");
    expect(panel).toHaveTextContent("Objetivo alcançado");
    expect(panel).toHaveTextContent("GitHub");
    expect(panel).toHaveTextContent("1,5 s");
    expect(within(panel).queryByRole("button", { name: /executar|aprovar|editar/i })).toBeNull();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("Abrir detalhes do agente navega para /?agentId=<id>", async () => {
    installApi([() => json({ agents: [agent("a")] })]);
    renderPage();
    await userEvent.click(within(await screen.findByRole("list", { name: "Agentes" })).getByRole("button"));

    await userEvent.click(await screen.findByRole("button", { name: "Abrir detalhes do agente" }));

    expect(`${window.location.pathname}${window.location.search}`).toBe("/?agentId=a");
  });

  it("ao sair da cena, a conexão é encerrada", async () => {
    installApi([() => json({ agents: [] })]);
    const { unmount } = renderPage();
    await screen.findByText("Nenhum agente para mostrar");

    unmount();

    expect(FakeSocket.all[0]?.closed).toBe(true);
  });
});
