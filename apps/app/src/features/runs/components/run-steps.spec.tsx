import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, RunDetail, RunStep } from "../types";
import { labelOf, runStepSchema, STOP_REASON_LABEL, transitionPath } from "../types";
import { RunsList } from "./runs-list";

const AGENT_ID = "00000000-0000-4000-8000-000000000001";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeStep(overrides: Partial<RunStep> & Pick<RunStep, "iteration">): RunStep {
  return {
    decision: "final_answer",
    decisionSource: "provider",
    usage: { inputTokens: 0, outputTokens: 0, estimated: false },
    thought: null,
    toolCalls: [],
    observations: [],
    approval: null,
    transitions: [],
    startedAt: "2026-12-10T10:00:00.000Z",
    durationMs: 100,
    ...overrides,
  };
}

const toolStep = makeStep({
  iteration: 1,
  decision: "tool_calls",
  thought: "Vou consultar o clima.",
  toolCalls: [
    { id: "c1", toolId: "get_temperature", input: '{"latitude":-23.5,"longitude":-46.6}' },
  ],
  observations: [
    { toolCallId: "c1", toolId: "get_temperature", ok: true, content: '{"temperature":21}' },
  ],
  transitions: [
    { from: "idle", to: "perceiving", at: "2026-12-10T10:00:00.000Z" },
    { from: "perceiving", to: "reasoning", at: "2026-12-10T10:00:00.000Z" },
    { from: "reasoning", to: "acting", at: "2026-12-10T10:00:00.100Z" },
    { from: "acting", to: "observing", at: "2026-12-10T10:00:00.300Z" },
    { from: "observing", to: "perceiving", at: "2026-12-10T10:00:00.400Z" },
  ],
  durationMs: 420,
});

const finalStep = makeStep({
  iteration: 2,
  transitions: [
    { from: "perceiving", to: "reasoning", at: "2026-12-10T10:00:00.500Z" },
    { from: "reasoning", to: "completed", at: "2026-12-10T10:00:01.000Z" },
  ],
  durationMs: 1200,
});

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "00000000-0000-4000-8000-000000000901",
    agentId: AGENT_ID,
    origin: "manual",
    triggeredByRunId: null,
    status: "completed",
    input: "Quanto faz em São Paulo?",
    output: "Faz 21 °C.",
    error: null,
    durationMs: 1800,
    model: "gpt-4.1-mini",
    temperature: 0.7,
    startedAt: "2026-12-10T10:00:00.000Z",
    goal: "Quanto faz em São Paulo?",
    iterations: 2,
    stopReason: "goal_achieved",
    requiresApproval: false,
    usageTotal: { inputTokens: 0, outputTokens: 0, estimated: false },
    guardrailEvents: [],
    ...overrides,
  };
}

function detailOf(run: Run, steps: RunStep[]): RunDetail {
  return { ...run, steps };
}

type FakeOptions = {
  runs: Run[];
  details?: Record<string, RunDetail | Response | (() => Response)>;
};

/** `fetch` falso: lista de runs e detalhe por id. Registra as chamadas de detalhe. */
function installApi({ runs, details = {} }: FakeOptions) {
  const detailCalls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const { pathname } = new URL(url);
      const detail = /^\/agents\/[^/]+\/runs\/([^/]+)$/.exec(pathname);
      if (detail !== null) {
        const runId = detail[1] ?? "";
        detailCalls.push(runId);
        const entry = details[runId];
        if (entry === undefined)
          return json({ message: "Run não encontrado.", statusCode: 404 }, 404);
        if (typeof entry === "function") return entry();
        if (entry instanceof Response) return entry;
        return json(entry);
      }
      return json(runs);
    }),
  );
  return { detailCalls };
}

function renderList() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RunsList agentId={AGENT_ID} />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

async function openSteps(user: ReturnType<typeof userEvent.setup>, name = /Ver passos do run/) {
  await user.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog", { name: "Passos do run" });
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("rótulos do loop", () => {
  it("traduz valores conhecidos e devolve o valor cru quando desconhecido", () => {
    expect(labelOf(STOP_REASON_LABEL, "max_iterations")).toBe("Limite de iterações");
    expect(labelOf(STOP_REASON_LABEL, "novo_motivo")).toBe("novo_motivo");
    expect(labelOf(STOP_REASON_LABEL, "toString")).toBe("toString");
  });

  it("monta a sequência de estados sem repetir o estado em que a transição seguinte continua", () => {
    expect(transitionPath(toolStep.transitions)).toEqual([
      "Ocioso",
      "Perceber",
      "Raciocinar",
      "Agir",
      "Observar",
      "Perceber",
    ]);
    expect(transitionPath([])).toEqual([]);
    expect(
      transitionPath([
        { from: "a", to: "b" },
        { from: "c", to: "d" },
      ]),
    ).toEqual(["a", "b", "c", "d"]);
  });
});

describe("RunsList — resumo do run", () => {
  it("mostra iterações e motivo de parada junto de entrada e saída", async () => {
    installApi({
      runs: [
        makeRun(),
        makeRun({ id: "r-2", iterations: 1, stopReason: "goal_achieved" }),
        makeRun({
          id: "r-3",
          status: "failed",
          output: null,
          error: "O agente não alcançou o objetivo em 5 iterações.",
          iterations: 5,
          stopReason: "max_iterations",
        }),
      ],
    });
    renderList();

    expect(await screen.findByText("2 iterações · Objetivo alcançado")).toBeInTheDocument();
    expect(screen.getByText("1 iteração · Objetivo alcançado")).toBeInTheDocument();
    expect(screen.getByText("5 iterações · Limite de iterações")).toBeInTheDocument();
    expect(screen.getAllByText("Quanto faz em São Paulo?").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Faz 21 °C.").length).toBe(2);
  });

  it("mostra o valor cru de um stopReason desconhecido sem quebrar a lista", async () => {
    installApi({ runs: [makeRun({ stopReason: "cancelado_pelo_futuro" })] });
    renderList();

    expect(await screen.findByText("2 iterações · cancelado_pelo_futuro")).toBeInTheDocument();
  });

  it("dá um nome acessível distinto ao botão de cada run", async () => {
    installApi({
      runs: [makeRun(), makeRun({ id: "r-2", startedAt: "2026-12-10T10:05:30.000Z" })],
    });
    renderList();

    const buttons = await screen.findAllByRole("button", { name: /Ver passos do run de/ });
    const names = buttons.map((button) => button.getAttribute("aria-label"));
    expect(new Set(names).size).toBe(2);
  });
});

describe("RunStepsSheet — painel de passos", () => {
  it("abre sobre o histórico, faz uma única busca e lista as iterações em ordem", async () => {
    const run = makeRun();
    const api = installApi({
      runs: [run],
      details: { [run.id]: detailOf(run, [toolStep, finalStep]) },
    });
    const user = renderList();

    const panel = await openSteps(user);

    expect(await within(panel).findByRole("heading", { name: "Iteração 1" })).toBeInTheDocument();
    const headings = within(panel)
      .getAllByRole("heading", { level: 4 })
      .map((h) => h.textContent);
    expect(headings).toEqual(["Iteração 1", "Iteração 2"]);
    expect(api.detailCalls).toEqual([run.id]);
    expect(within(panel).getByText("Chamou tools")).toBeInTheDocument();
    expect(within(panel).getByText("Resposta final")).toBeInTheDocument();
    expect(within(panel).getByText("420 ms")).toBeInTheDocument();
    expect(within(panel).getByText("1,2 s")).toBeInTheDocument();
  });

  it("mostra cabeçalho, texto do modelo, tool com entrada e resultado, e as transições", async () => {
    const run = makeRun();
    installApi({ runs: [run], details: { [run.id]: detailOf(run, [toolStep, finalStep]) } });
    const user = renderList();

    const panel = await openSteps(user);
    await within(panel).findByRole("heading", { name: "Iteração 1" });

    expect(within(panel).getByLabelText("Objetivo")).toHaveTextContent("Quanto faz em São Paulo?");
    expect(within(panel).getByText("Objetivo alcançado")).toBeInTheDocument();
    expect(within(panel).getByText("2 iterações")).toBeInTheDocument();
    expect(within(panel).getByText("Concluído")).toBeInTheDocument();
    expect(within(panel).getByLabelText("Texto do modelo")).toHaveTextContent(
      "Vou consultar o clima.",
    );
    expect(within(panel).getByText("get_temperature")).toBeInTheDocument();
    // Entrada e resultado aparecem exatamente como a API devolveu (texto serializado).
    expect(within(panel).getByLabelText("Entrada")).toHaveTextContent(
      '{"latitude":-23.5,"longitude":-46.6}',
    );
    expect(within(panel).getByText("Sucesso")).toBeInTheDocument();
    expect(within(panel).getByLabelText("Resultado")).toHaveTextContent('{"temperature":21}');
    expect(
      within(panel).getByText("Ocioso → Perceber → Raciocinar → Agir → Observar → Perceber"),
    ).toBeInTheDocument();
    expect(within(panel).getByText("Perceber → Raciocinar → Concluído")).toBeInTheDocument();
  });

  it("marca em texto o passo decidido pelo cache e deixa o passo do provedor sem selo", async () => {
    const run = makeRun();
    const cached = makeStep({ iteration: 1, decisionSource: "cache" });
    installApi({
      runs: [run],
      details: { [run.id]: detailOf(run, [cached, { ...toolStep, iteration: 2 }]) },
    });
    const user = renderList();

    const panel = await openSteps(user);
    await within(panel).findByRole("heading", { name: "Iteração 1" });

    // Texto (não só cor): aparece uma vez, só no passo do cache.
    expect(within(panel).getAllByText("Decisão do cache")).toHaveLength(1);
    const [first, second] = within(panel)
      .getAllByRole("listitem")
      .filter((item) => item.querySelector("h4"));
    expect(within(first!).getByText("Decisão do cache")).toBeInTheDocument();
    expect(within(second!).queryByText("Decisão do cache")).not.toBeInTheDocument();
  });

  it("resposta de uma API sem decisionSource é lida como decisão do provedor", () => {
    const { decisionSource, ...legacy } = makeStep({ iteration: 1 });
    expect(decisionSource).toBe("provider");
    expect(runStepSchema.parse(legacy).decisionSource).toBe("provider");
    expect(runStepSchema.safeParse({ ...legacy, decisionSource: "outro" }).success).toBe(false);
  });

  it("omite o texto do modelo quando thought é null", async () => {
    const run = makeRun({ iterations: 1 });
    installApi({ runs: [run], details: { [run.id]: detailOf(run, [finalStep]) } });
    const user = renderList();

    const panel = await openSteps(user);
    await within(panel).findByRole("heading", { name: "Iteração 2" });

    expect(within(panel).queryByLabelText("Texto do modelo")).not.toBeInTheDocument();
  });

  it("mostra Erro em texto e a mensagem quando a tool falhou", async () => {
    const run = makeRun({ iterations: 1 });
    const failing = makeStep({
      iteration: 1,
      decision: "tool_calls",
      toolCalls: [{ id: "c1", toolId: "get_temperature", input: '{"latitude":200}' }],
      observations: [
        {
          toolCallId: "c1",
          toolId: "get_temperature",
          ok: false,
          content: "Entrada inválida para a tool get_temperature.",
        },
      ],
    });
    installApi({ runs: [run], details: { [run.id]: detailOf(run, [failing]) } });
    const user = renderList();

    const panel = await openSteps(user);

    expect(await within(panel).findByText("Erro")).toBeInTheDocument();
    expect(within(panel).getByLabelText("Mensagem de erro")).toHaveTextContent(
      "Entrada inválida para a tool get_temperature.",
    );
  });

  it("mostra a observação sem chamada correspondente identificada pela tool", async () => {
    const run = makeRun({ iterations: 1 });
    const orphan = makeStep({
      iteration: 1,
      decision: "tool_calls",
      observations: [
        {
          toolCallId: "c9",
          toolId: "run_command",
          ok: false,
          content: "Limite de tools por iteração excedido.",
        },
      ],
    });
    installApi({ runs: [run], details: { [run.id]: detailOf(run, [orphan]) } });
    const user = renderList();

    const panel = await openSteps(user);

    expect(await within(panel).findByText("run_command")).toBeInTheDocument();
    expect(within(panel).getByLabelText("Mensagem de erro")).toHaveTextContent(
      "Limite de tools por iteração excedido.",
    );
  });

  it('mostra "Sem resultado registrado" para tool chamada sem observação', async () => {
    const run = makeRun({
      status: "failed",
      output: null,
      error: "A execução excedeu o tempo limite de 60 s.",
      iterations: 1,
      stopReason: "timeout",
    });
    const interrupted = makeStep({
      iteration: 1,
      decision: "tool_calls",
      toolCalls: [{ id: "c1", toolId: "ask_openai", input: "{}" }],
    });
    installApi({ runs: [run], details: { [run.id]: detailOf(run, [interrupted]) } });
    const user = renderList();

    const panel = await openSteps(user);

    expect(await within(panel).findByText("Sem resultado registrado")).toBeInTheDocument();
    expect(within(panel).getByText("Tempo esgotado")).toBeInTheDocument();
    expect(within(panel).getByLabelText("Erro")).toHaveTextContent(
      "A execução excedeu o tempo limite de 60 s.",
    );
  });

  it("passo com decisão error mostra o rótulo e o erro do run fica no cabeçalho", async () => {
    const run = makeRun({
      status: "failed",
      output: null,
      error: "Falha ao executar o agente.",
      iterations: 1,
      stopReason: "error",
    });
    const broken = makeStep({ iteration: 1, decision: "error" });
    installApi({ runs: [run], details: { [run.id]: detailOf(run, [broken]) } });
    const user = renderList();

    const panel = await openSteps(user);

    await within(panel).findByRole("heading", { name: "Iteração 1" });
    expect(within(panel).getAllByText("Erro").length).toBeGreaterThan(0);
    expect(within(panel).getByLabelText("Erro")).toHaveTextContent("Falha ao executar o agente.");
  });

  it("mostra o valor cru de decisão e estados desconhecidos", async () => {
    const run = makeRun({ iterations: 1 });
    const future = makeStep({
      iteration: 1,
      decision: "replan",
      transitions: [{ from: "idle", to: "planning", at: "2026-12-10T10:00:00.000Z" }],
    });
    installApi({ runs: [run], details: { [run.id]: detailOf(run, [future]) } });
    const user = renderList();

    const panel = await openSteps(user);

    expect(await within(panel).findByText("replan")).toBeInTheDocument();
    expect(within(panel).getByText("Ocioso → planning")).toBeInTheDocument();
  });

  it("run sem passos mostra o aviso e não chama a API", async () => {
    const run = makeRun({ iterations: 0, stopReason: "goal_achieved" });
    const api = installApi({ runs: [run] });
    const user = renderList();

    const panel = await openSteps(user);

    expect(within(panel).getByText("Sem passos registrados para este run.")).toBeInTheDocument();
    expect(within(panel).getByText("Sem iterações")).toBeInTheDocument();
    expect(api.detailCalls).toEqual([]);
  });

  it("mostra o cabeçalho imediatamente e o carregando enquanto o detalhe não chega", async () => {
    const run = makeRun();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = installApi({ runs: [run] });
    const base = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (/\/runs\/[^/]+$/.test(new URL(url).pathname)) {
          api.detailCalls.push("slow");
          await gate;
          return json(detailOf(run, [finalStep]));
        }
        return base(input, init);
      }),
    );
    const user = renderList();

    const panel = await openSteps(user);

    expect(within(panel).getByLabelText("Objetivo")).toHaveTextContent("Quanto faz em São Paulo?");
    expect(within(panel).getByRole("status")).toHaveTextContent("Carregando passos…");
    release?.();
    expect(await within(panel).findByRole("heading", { name: "Iteração 2" })).toBeInTheDocument();
    expect(within(panel).queryByRole("status")).not.toBeInTheDocument();
  });

  it("erro do servidor mostra o alerta e Tentar novamente refaz a busca", async () => {
    const run = makeRun();
    let healthy = false;
    const api = installApi({
      runs: [run],
      details: {
        [run.id]: () => (healthy ? json(detailOf(run, [finalStep])) : json({ message: "x" }, 500)),
      },
    });
    const user = renderList();

    const panel = await openSteps(user);
    expect(
      await within(panel).findByText("Não foi possível carregar os passos"),
    ).toBeInTheDocument();
    expect(within(panel).getByText(/erro interno/)).toBeInTheDocument();

    healthy = true;
    await user.click(within(panel).getByRole("button", { name: "Tentar novamente" }));

    expect(await within(panel).findByRole("heading", { name: "Iteração 2" })).toBeInTheDocument();
    expect(api.detailCalls).toHaveLength(2);
  });

  it('404 mostra "Run não encontrado." e o botão Fechar fecha o painel', async () => {
    const run = makeRun();
    const api = installApi({ runs: [run], details: {} });
    const user = renderList();

    const panel = await openSteps(user);
    expect(await within(panel).findByText("Run não encontrado.")).toBeInTheDocument();
    expect(
      within(panel).queryByRole("button", { name: "Tentar novamente" }),
    ).not.toBeInTheDocument();

    const close = within(panel).getAllByRole("button", { name: "Fechar" });
    await user.click(close[0] as HTMLElement);

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Passos do run" })).not.toBeInTheDocument(),
    );
    expect(api.detailCalls).toHaveLength(1);
  });

  it("resposta fora do contrato vira a mensagem padrão de resposta inválida", async () => {
    const run = makeRun();
    installApi({
      runs: [run],
      details: { [run.id]: json({ ...run, steps: [{ iteration: "um" }] }) },
    });
    const user = renderList();

    const panel = await openSteps(user);

    expect(
      await within(panel).findByText("A API devolveu uma resposta inesperada. Tente novamente."),
    ).toBeInTheDocument();
  });

  it("reabrir o painel do mesmo run não busca de novo", async () => {
    const run = makeRun();
    const api = installApi({ runs: [run], details: { [run.id]: detailOf(run, [finalStep]) } });
    const user = renderList();

    const panel = await openSteps(user);
    await within(panel).findByRole("heading", { name: "Iteração 2" });
    await user.click(within(panel).getAllByRole("button", { name: "Fechar" })[0] as HTMLElement);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Passos do run" })).not.toBeInTheDocument(),
    );

    const reopened = await openSteps(user);
    expect(
      await within(reopened).findByRole("heading", { name: "Iteração 2" }),
    ).toBeInTheDocument();
    expect(api.detailCalls).toHaveLength(1);
  });

  it("não busca o detalhe enquanto o painel está fechado", async () => {
    const run = makeRun();
    const api = installApi({ runs: [run], details: { [run.id]: detailOf(run, [finalStep]) } });
    renderList();

    await screen.findByRole("button", { name: /Ver passos do run/ });

    expect(api.detailCalls).toEqual([]);
  });

  it("renderiza markdown no conteúdo do modelo sem interpretar HTML cru", async () => {
    const run = makeRun({ iterations: 1 });
    const hostile = makeStep({
      iteration: 1,
      decision: "tool_calls",
      thought:
        "<img src=x onerror=alert(1)> **negrito** [link](https://exemplo.test) [js](javascript:alert(1)) ![pixel](https://exemplo.test/p.png)",
      toolCalls: [{ id: "c1", toolId: "get_temperature", input: "<script>alert(1)</script>" }],
      observations: [
        {
          toolCallId: "c1",
          toolId: "get_temperature",
          ok: true,
          content: '<a href="https://exemplo.test">clique</a> **cru**',
        },
      ],
    });
    installApi({ runs: [run], details: { [run.id]: detailOf(run, [hostile]) } });
    const user = renderList();

    const panel = await openSteps(user);
    await within(panel).findByRole("heading", { name: "Iteração 1" });

    const thought = within(panel).getByLabelText("Texto do modelo");
    expect(thought).toHaveTextContent("<img src=x onerror=alert(1)>");
    expect(thought.querySelector("strong")).toHaveTextContent("negrito");
    const links = thought.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "https://exemplo.test");
    expect(links[0]).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(thought.querySelector("img, script")).toBeNull();

    // Dado literal de tool continua texto puro.
    expect(within(panel).getByLabelText("Entrada")).toHaveTextContent("<script>alert(1)</script>");
    const result = within(panel).getByLabelText("Resultado");
    expect(result).toHaveTextContent('<a href="https://exemplo.test">clique</a> **cru**');
    expect(result.querySelector("a, strong")).toBeNull();
    expect(panel.querySelector("img, script")).toBeNull();
  });

  it("renderiza markdown na entrada e na saída do run", async () => {
    const run = makeRun({
      input: "Liste **três** itens:\n\n- a\n- b\n- c",
      output: "# Resumo\n\nUse `bun install`.",
      iterations: 0,
    });
    installApi({ runs: [run], details: {} });
    renderList();

    const input = await screen.findByLabelText("Entrada");
    expect(input.querySelector("strong")).toHaveTextContent("três");
    expect(input.querySelectorAll("li")).toHaveLength(3);
    const output = screen.getByLabelText("Saída");
    expect(output.querySelector("h1")).toHaveTextContent("Resumo");
    expect(output.querySelector("code")).toHaveTextContent("bun install");
  });
});

describe("guardrails e uso de tokens (spec 0014)", () => {
  it("traduz os novos motivos de parada", () => {
    expect(labelOf(STOP_REASON_LABEL, "guardrail_blocked")).toBe("Bloqueado por guardrail");
    expect(labelOf(STOP_REASON_LABEL, "budget_exceeded")).toBe("Orçamento de tokens excedido");
  });

  it("run de API antiga, sem uso nem eventos, continua válido", () => {
    const parsed = runStepSchema.parse({
      iteration: 1,
      decision: "final_answer",
      thought: null,
      toolCalls: [],
      observations: [],
      transitions: [],
      startedAt: "2026-12-10T10:00:00.000Z",
      durationMs: 1,
    });
    expect(parsed.usage).toEqual({ inputTokens: 0, outputTokens: 0, estimated: false });
  });

  it("run bloqueado mostra o selo com a regra e a lista de eventos, sem conteúdo", async () => {
    const blocked = makeRun({
      status: "failed",
      iterations: 0,
      output: null,
      error: "Saída bloqueada por política de segurança (instructions_leak).",
      stopReason: "guardrail_blocked",
      guardrailEvents: [
        { phase: "output", rule: "instructions_leak", action: "blocked", iteration: 1 },
      ],
    });
    installApi({ runs: [blocked] });
    const user = renderList();

    const dialog = await openSteps(user);

    expect(within(dialog).getByText("Bloqueado por guardrail: Vazamento das instruções")).toBeInTheDocument();
    const events = within(dialog).getByRole("region", { name: "Eventos de guardrail" });
    expect(within(events).getByText("Bloqueado")).toBeInTheDocument();
    expect(within(events).getByText(/Saída \(iteração 1\)/)).toBeInTheDocument();
  });

  it("mostra o total de tokens no cabeçalho e, por passo, com ~ quando estimado", async () => {
    const run = makeRun({ usageTotal: { inputTokens: 1000, outputTokens: 234, estimated: true } });
    const step = makeStep({
      iteration: 1,
      usage: { inputTokens: 1000, outputTokens: 234, estimated: true },
    });
    installApi({ runs: [run], details: { [run.id]: detailOf(run, [step]) } });
    const user = renderList();

    const dialog = await openSteps(user);

    expect(within(dialog).getAllByText(/~1\.234 tokens/).length).toBeGreaterThanOrEqual(2);
  });

  it("run sem uso registrado mostra traço", async () => {
    installApi({ runs: [makeRun({ iterations: 0 })] });
    const user = renderList();
    const dialog = await openSteps(user);
    const item = within(dialog).getByText("Tokens").parentElement;
    expect(item).toHaveTextContent("—");
  });
});
