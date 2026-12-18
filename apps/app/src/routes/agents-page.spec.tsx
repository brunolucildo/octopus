import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent } from "@/features/agents/types";
import type { Run, RunDetail } from "@/features/runs/types";
import { Toaster } from "@/components/ui/sonner";
import { AgentsPage } from "./agents-page";

type Call = { method: string; path: string; body: unknown };

const suporte: Agent = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Suporte N1",
  description: "Atende clientes",
  instructions: "Responda com cordialidade.",
  model: "gpt-4.1-mini",
  temperature: 0.7,
  executionMode: "loop",
  defaultPrompt: null,
  allowedTools: [],
  requiresApproval: false,
  guardrails: { judge: false, pii: "flag" },
  trigger: { type: "webhook", config: { endpoint: "https://exemplo.test/hook" } },
  status: "active",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-08T15:30:00.000Z",
};

const resumo: Agent = {
  id: "00000000-0000-4000-8000-000000000002",
  name: "Resumo diário",
  description: null,
  instructions: "Resuma as vendas.",
  model: "gpt-4.1-mini",
  temperature: 1,
  executionMode: "loop",
  defaultPrompt: null,
  allowedTools: [],
  requiresApproval: false,
  guardrails: { judge: false, pii: "flag" },
  trigger: null,
  status: "inactive",
  createdAt: "2026-12-02T10:00:00.000Z",
  updatedAt: "2026-12-09T09:00:00.000Z",
};

const TOOLS = [
  { id: "get_temperature", description: "Busca a temperatura atual de uma coordenada." },
  { id: "get_news", description: "Busca manchetes recentes." },
  { id: "run_command", description: "Executa um comando liberado no servidor.", sensitive: true },
];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** `fetch` falso com um banco em memória que segue o contrato da API de agentes. */
function installFakeApi(
  initial: Agent[],
  options: {
    failList?: boolean;
    runs?: Run[];
    /** Detalhe (com passos) servido por `GET /agents/:id/runs/:runId`, por id do run. */
    details?: Record<string, RunDetail>;
    /** Passos que o `POST` devolve junto do run recém-executado. */
    postSteps?: RunDetail["steps"];
    failRuns?: boolean;
    failTools?: boolean;
    failPatch?: boolean;
  } = {},
) {
  const agents = [...initial];
  const runs = [...(options.runs ?? [])];
  let failRuns = options.failRuns ?? false;
  const calls: Call[] = [];
  let failList = options.failList ?? false;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url).pathname;
    const method = init?.method ?? "GET";
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });

    if (path === "/tools") {
      if (options.failTools) return json({ message: "erro", statusCode: 500 }, 500);
      return json(TOOLS);
    }
    if (path === "/agents" && method === "GET") {
      if (failList) throw new TypeError("Failed to fetch");
      return json(agents);
    }
    if (path === "/agents" && method === "POST") {
      const input = body as Partial<Agent>;
      if (agents.some((agent) => agent.name === input.name)) {
        return json({ message: "Já existe um agente com este nome.", statusCode: 409 }, 409);
      }
      const created: Agent = {
        id: `00000000-0000-4000-8000-0000000001${agents.length}`,
        name: input.name ?? "",
        description: input.description ?? null,
        instructions: input.instructions ?? "",
        model: input.model ?? "gpt-4.1-mini",
        temperature: input.temperature ?? 1,
        executionMode: input.executionMode ?? "loop",
        defaultPrompt: input.defaultPrompt ?? null,
        allowedTools: input.allowedTools ?? [],
        requiresApproval: input.requiresApproval ?? false,
        guardrails: { judge: input.guardrails?.judge ?? false, pii: input.guardrails?.pii ?? "flag" },
        trigger: input.trigger ?? null,
        status: input.status ?? "active",
        createdAt: "2026-12-09T20:00:00.000Z",
        updatedAt: "2026-12-09T20:00:00.000Z",
      };
      agents.push(created);
      return json(created, 201);
    }

    const detailMatch = /^\/agents\/([^/]+)\/runs\/([^/]+)$/.exec(path);
    if (detailMatch !== null && method === "GET") {
      const detail = options.details?.[detailMatch[2] ?? ""];
      if (detail === undefined || detail.agentId !== detailMatch[1])
        return json({ message: "Run não encontrado.", statusCode: 404 }, 404);
      return json(detail);
    }

    const runsMatch = /^\/agents\/([^/]+)\/runs$/.exec(path);
    if (runsMatch !== null) {
      const agent = agents.find((candidate) => candidate.id === runsMatch[1]);
      if (agent === undefined)
        return json({ message: "Agente não encontrado.", statusCode: 404 }, 404);
      if (method === "GET") {
        if (failRuns) return json({ message: "erro", statusCode: 500 }, 500);
        return json(runs.filter((run) => run.agentId === agent.id));
      }
      if (agent.status === "inactive")
        return json({ message: "Ative o agente para executá-lo.", statusCode: 409 }, 409);
      const typed = (body as { input?: string }).input;
      const input = agent.trigger?.type === "cron" ? (agent.defaultPrompt ?? "") : (typed ?? "");
      const run: Run = {
        id: `00000000-0000-4000-8000-0000000009${runs.length}`,
        agentId: agent.id,
        origin: "manual",
        triggeredByRunId: null,
        status: "completed",
        input,
        output: "Resposta do agente.",
        error: null,
        durationMs: 1200,
        model: agent.model,
        temperature: agent.temperature,
        startedAt: "2026-12-09T22:00:00.000Z",
        goal: input,
        iterations: 1,
        stopReason: "goal_achieved",
        requiresApproval: false,
        usageTotal: { inputTokens: 0, outputTokens: 0, estimated: false },
        guardrailEvents: [],
      };
      runs.unshift(run);
      return json({ ...run, steps: options.postSteps ?? [] }, 201);
    }

    const id = path.split("/")[2];
    const index = agents.findIndex((agent) => agent.id === id);
    const current = agents[index];
    if (current === undefined)
      return json({ message: "Agente não encontrado.", statusCode: 404 }, 404);
    if (method === "GET") return json(current);
    if (method === "PATCH") {
      if (options.failPatch) return json({ message: "Erro interno.", statusCode: 500 }, 500);
      const updated = {
        ...current,
        ...(body as Partial<Agent>),
        updatedAt: "2026-12-09T21:00:00.000Z",
      };
      agents[index] = updated;
      return json(updated);
    }
    if (method === "DELETE") {
      agents.splice(index, 1);
      return new Response(null, { status: 204 });
    }
    return json({ message: "Método não permitido." }, 405);
  });

  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    recover: () => {
      failList = false;
      failRuns = false;
    },
    writes: () => calls.filter((call) => call.method !== "GET"),
  };
}

function renderPage({ withToaster = false }: { withToaster?: boolean } = {}) {
  // `useToolsQuery` define o próprio `retry` (uma repetição em erro de rede/5xx), que vale mais que o
  // `retry: false` padrão. Sem `retryDelay: 0` o erro do catálogo só aparece após 1 s de espera, o
  // mesmo limite do `findBy*`, e o teste passa ou falha conforme a carga da máquina.
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <AgentsPage />
      {withToaster && <Toaster />}
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AgentsPage — listagem", () => {
  it("lista os agentes com modelo, tipo de trigger e status", async () => {
    installFakeApi([suporte, resumo]);
    renderPage();

    const row = await screen.findByRole("button", { name: /Suporte N1/ });
    expect(row).toHaveTextContent("gpt-4.1-mini");
    expect(row).toHaveTextContent("Webhook");
    expect(row).toHaveTextContent("Ativo");
    expect(screen.getByRole("button", { name: /Resumo diário/ })).toHaveTextContent("Sem trigger");
    expect(screen.getByRole("button", { name: /Resumo diário/ })).toHaveTextContent("Inativo");
    expect(screen.getByText("2 agentes")).toBeInTheDocument();
  });

  it("mostra o estado vazio com a ação de criar", async () => {
    installFakeApi([]);
    const user = renderPage();

    expect(await screen.findByText("Nenhum agente criado ainda")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    expect(await screen.findByRole("dialog", { name: "Novo agente" })).toBeInTheDocument();
  });

  it("mostra erro de rede e recarrega ao tentar novamente", async () => {
    const api = installFakeApi([suporte], { failList: true });
    const user = renderPage();

    expect(await screen.findByText(/Não foi possível conectar à API/)).toBeInTheDocument();

    api.recover();
    await user.click(screen.getByRole("button", { name: "Tentar novamente" }));

    expect(await screen.findByRole("button", { name: /Suporte N1/ })).toBeInTheDocument();
  });
});

describe("AgentsPage — criar", () => {
  it("bloqueia o envio vazio, mostra erros nos campos e foca o primeiro", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    const name = screen.getByRole("textbox", { name: /Nome/ });
    expect(name).toBeInvalid();
    expect(name).toHaveAccessibleDescription("Informe o nome do agente.");
    expect(screen.getByRole("textbox", { name: /Instruções/ })).toBeInvalid();
    expect(name).toHaveFocus();
    expect(api.writes()).toEqual([]);
  });

  it("cria o agente só com os campos preenchidos e abre o detalhe", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    await user.type(screen.getByRole("textbox", { name: /Nome/ }), "  Triagem  ");
    await user.type(screen.getByRole("textbox", { name: /Instruções/ }), "Classifique e-mails.");
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    const detail = await screen.findByRole("dialog", { name: "Triagem" });
    expect(within(detail).getByText("gpt-4.1-mini")).toBeInTheDocument();
    expect(api.writes()).toEqual([
      {
        method: "POST",
        path: "/agents",
        body: { name: "Triagem", instructions: "Classifique e-mails.", status: "active" },
      },
    ]);
    // A lista fica atrás do painel modal (aria-hidden), por isso `hidden: true`.
    expect(
      await screen.findByRole("button", { name: /Triagem/, hidden: true }),
    ).toBeInTheDocument();
  });

  it("envia só o trigger escolhido e valida o endpoint antes de chamar a API", async () => {
    const api = installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    await user.type(screen.getByRole("textbox", { name: /Nome/ }), "Hook");
    await user.type(screen.getByRole("textbox", { name: /Instruções/ }), "Faça algo.");
    await user.click(screen.getByRole("radio", { name: "Webhook" }));
    await user.type(screen.getByRole("textbox", { name: /Endpoint/ }), "/relativo");
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    expect(screen.getByRole("textbox", { name: /Endpoint/ })).toBeInvalid();
    expect(api.writes()).toEqual([]);

    await user.clear(screen.getByRole("textbox", { name: /Endpoint/ }));
    await user.type(screen.getByRole("textbox", { name: /Endpoint/ }), "https://exemplo.test/hook");
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    await screen.findByRole("dialog", { name: "Hook" });
    expect(api.writes()[0]?.body).toMatchObject({
      trigger: { type: "webhook", config: { endpoint: "https://exemplo.test/hook" } },
    });
  });

  it("mostra o 409 no campo nome e mantém o que foi digitado", async () => {
    installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    await user.type(screen.getByRole("textbox", { name: /Nome/ }), "Suporte N1");
    await user.type(screen.getByRole("textbox", { name: /Instruções/ }), "Faça algo.");
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    const name = screen.getByRole("textbox", { name: /Nome/ });
    await waitFor(() =>
      expect(name).toHaveAccessibleDescription("Já existe um agente com este nome."),
    );
    expect(name).toHaveValue("Suporte N1");
    expect(screen.getByRole("textbox", { name: /Instruções/ })).toHaveValue("Faça algo.");
  });

  it("pede confirmação antes de descartar um formulário alterado", async () => {
    installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    await user.type(screen.getByRole("textbox", { name: /Nome/ }), "Rascunho");
    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(
      await screen.findByRole("alertdialog", { name: "Descartar alterações?" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Continuar editando" }));
    expect(screen.getByRole("textbox", { name: /Nome/ })).toHaveValue("Rascunho");

    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    await user.click(await screen.findByRole("button", { name: "Descartar" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Novo agente" })).not.toBeInTheDocument(),
    );
  });
});

describe("AgentsPage — temperatura", () => {
  it("o termômetro e o campo numérico andam juntos", async () => {
    const api = installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    const slider = screen.getByRole("slider", { name: /Temperatura/ });
    const field = screen.getByRole("spinbutton", { name: /Temperatura/ });
    expect(slider).toHaveValue("1");
    expect(slider).toHaveAttribute("min", "0.1");
    expect(slider).toHaveAttribute("max", "2");

    // As setas do teclado são nativas do <input type="range"> (conferido no browser); aqui só a mudança.
    fireEvent.change(slider, { target: { value: "1.2" } });
    expect(field).toHaveValue(1.2);

    await user.clear(field);
    await user.type(field, "0.4");
    expect(slider).toHaveValue("0.4");
    expect(api.writes()).toEqual([]);
  });

  it("o formulário de criação já vem com 1.0 e os limites do campo", async () => {
    installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));

    const field = screen.getByRole("spinbutton", { name: /Temperatura/ });
    expect(field).toHaveValue(1);
    expect(field).toHaveAttribute("min", "0.1");
    expect(field).toHaveAttribute("max", "2");
    expect(field).toHaveAttribute("step", "0.1");
    expect(field).toHaveAccessibleDescription(/De 0.1 a 2.0, em passos de 0.1. Padrão 1.0./);
  });

  it("cria com a temperatura escolhida", async () => {
    const api = installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    await user.type(screen.getByRole("textbox", { name: /Nome/ }), "Criativo");
    await user.type(screen.getByRole("textbox", { name: /Instruções/ }), "Escreva histórias.");
    const field = screen.getByRole("spinbutton", { name: /Temperatura/ });
    await user.clear(field);
    await user.type(field, "1.8");
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    const detail = await screen.findByRole("dialog", { name: "Criativo" });
    expect(within(detail).getByText("1.8")).toBeInTheDocument();
    expect(api.writes()[0]?.body).toMatchObject({ name: "Criativo", temperature: 1.8 });
  });

  it("cria em single-shot e o detalhe mostra o modo de execução", async () => {
    const api = installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    await user.type(screen.getByRole("textbox", { name: /Nome/ }), "Rápido");
    await user.type(screen.getByRole("textbox", { name: /Instruções/ }), "Responda direto.");
    const loop = screen.getByRole("radio", { name: "Loop" });
    expect(loop).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Single-shot" }));
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    const detail = await screen.findByRole("dialog", { name: "Rápido" });
    expect(within(detail).getByText("Single-shot")).toBeInTheDocument();
    expect(api.writes()[0]?.body).toMatchObject({ name: "Rápido", executionMode: "single_shot" });
  });

  it("edita só o modo de execução e envia apenas esse campo", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    await user.click(await screen.findByRole("button", { name: "Editar" }));
    await user.click(screen.getByRole("radio", { name: "Single-shot" }));
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await screen.findByRole("dialog", { name: "Suporte N1" });
    expect(api.writes()).toEqual([
      { method: "PATCH", path: `/agents/${suporte.id}`, body: { executionMode: "single_shot" } },
    ]);
  });

  it("bloqueia o envio com temperatura inválida e mostra o erro no campo", async () => {
    const api = installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    await user.type(screen.getByRole("textbox", { name: /Nome/ }), "Quente");
    await user.type(screen.getByRole("textbox", { name: /Instruções/ }), "Fale.");
    const field = screen.getByRole("spinbutton", { name: /Temperatura/ });
    await user.clear(field);
    await user.type(field, "2.5");
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    expect(field).toBeInvalid();
    expect(field).toHaveAccessibleDescription(/entre 0.1 e 2.0/);
    expect(field).toHaveFocus();
    expect(api.writes()).toEqual([]);
  });

  it("edita só a temperatura e envia apenas esse campo", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    await user.click(await screen.findByRole("button", { name: "Editar" }));
    const field = screen.getByRole("spinbutton", { name: /Temperatura/ });
    expect(field).toHaveValue(0.7);
    await user.clear(field);
    await user.type(field, "1.3");
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    expect(within(detail).getByText("1.3")).toBeInTheDocument();
    expect(api.writes()).toEqual([
      { method: "PATCH", path: `/agents/${suporte.id}`, body: { temperature: 1.3 } },
    ]);
  });
});

describe("AgentsPage — detalhe e edição", () => {
  it("abre o detalhe com todos os campos do contrato", async () => {
    installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));

    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    expect(within(detail).getByText("Atende clientes")).toBeInTheDocument();
    expect(within(detail).getByText("Responda com cordialidade.")).toBeInTheDocument();
    expect(within(detail).getByText("gpt-4.1-mini")).toBeInTheDocument();
    expect(within(detail).getByText("0.7")).toBeInTheDocument();
    expect(within(detail).getByText("https://exemplo.test/hook")).toBeInTheDocument();
    expect(within(detail).getByText(suporte.id)).toBeInTheDocument();
  });

  it("edita enviando só o que mudou e limpa a descrição com null", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    await user.click(await screen.findByRole("button", { name: "Editar" }));

    expect(screen.getByRole("textbox", { name: /Nome/ })).toHaveValue("Suporte N1");
    await user.clear(screen.getByRole("textbox", { name: /Descrição/ }));
    await user.click(screen.getByRole("radio", { name: "Inativo" }));
    await user.click(screen.getByRole("radio", { name: "Sem trigger" }));
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await screen.findByRole("dialog", { name: "Suporte N1" });
    expect(api.writes()).toEqual([
      {
        method: "PATCH",
        path: `/agents/${suporte.id}`,
        body: { description: null, status: "inactive", trigger: null },
      },
    ]);
  });

  it("não chama a API quando nada foi alterado", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    await user.click(await screen.findByRole("button", { name: "Editar" }));
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await screen.findByRole("dialog", { name: "Suporte N1" });
    expect(api.writes()).toEqual([]);
  });

  it('mostra "Agente não encontrado" quando o agente sumiu no servidor', async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();
    const row = await screen.findByRole("button", { name: /Suporte N1/ });

    // Outra pessoa remove o agente depois que a lista foi carregada.
    await fetch(`http://localhost:3002/agents/${suporte.id}`, { method: "DELETE" });
    expect(api.writes()).toHaveLength(1);

    await user.click(row);

    expect(await screen.findByText("Agente não encontrado.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Atualizar lista" })).toBeInTheDocument();
  });
});

describe("AgentsPage — remover", () => {
  it("exige confirmação, não remove ao cancelar e remove ao confirmar", async () => {
    const api = installFakeApi([suporte, resumo]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    await user.click(await screen.findByRole("button", { name: "Remover" }));

    const confirmation = await screen.findByRole("alertdialog", { name: /Remover “Suporte N1”\?/ });
    await user.click(within(confirmation).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(api.writes()).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Remover" }));
    await user.click(await screen.findByRole("button", { name: "Remover agente" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Suporte N1/ })).not.toBeInTheDocument(),
    );
    expect(api.writes()).toEqual([
      { method: "DELETE", path: `/agents/${suporte.id}`, body: undefined },
    ]);
    expect(screen.getByText("1 agente")).toBeInTheDocument();
  });
});

const cronAgent: Agent = {
  ...suporte,
  id: "00000000-0000-4000-8000-000000000003",
  name: "Relatório diário",
  trigger: { type: "cron", config: { schedule: "0 9 * * 1-5" } },
  defaultPrompt: "Resuma as vendas de ontem.",
};

const falhou: Run = {
  id: "00000000-0000-4000-8000-000000000901",
  agentId: suporte.id,
  origin: "manual",
  triggeredByRunId: null,
  status: "failed",
  input: "Quem é você?",
  output: null,
  error: "Falha ao executar o agente: chave inválida.",
  durationMs: 1,
  model: "gpt-4.1-mini",
  temperature: 0.7,
  startedAt: "2026-12-09T21:00:00.000Z",
  goal: "Quem é você?",
  iterations: 1,
  stopReason: "error",
  requiresApproval: false,
  usageTotal: { inputTokens: 0, outputTokens: 0, estimated: false },
  guardrailEvents: [],
};

describe("AgentsPage — rodar agente", () => {
  it("roda com a pergunta digitada, mostra o run no histórico e limpa o campo", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    expect(await within(detail).findByText(/Nenhum run ainda/)).toBeInTheDocument();

    await user.type(within(detail).getByRole("textbox", { name: "Pergunta" }), "  Qual o prazo?  ");
    await user.click(within(detail).getByRole("button", { name: "Rodar agente" }));

    expect(await within(detail).findByText("Resposta do agente.")).toBeInTheDocument();
    expect(within(detail).getByText("Concluído")).toBeInTheDocument();
    expect(within(detail).getByText("manual")).toBeInTheDocument();
    expect(within(detail).getByText("1,2 s")).toBeInTheDocument();
    expect(within(detail).getByRole("textbox", { name: "Pergunta" })).toHaveValue("");
    expect(api.writes()).toEqual([
      { method: "POST", path: `/agents/${suporte.id}/runs`, body: { input: "Qual o prazo?" } },
    ]);
  });

  it("não chama a API com a pergunta vazia e mostra o erro no campo", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    await user.click(await within(detail).findByRole("button", { name: "Rodar agente" }));

    const field = within(detail).getByRole("textbox", { name: "Pergunta" });
    expect(field).toBeInvalid();
    expect(field).toHaveFocus();
    expect(within(detail).getByText("Escreva uma pergunta para o agente.")).toBeInTheDocument();
    expect(api.writes()).toEqual([]);
  });

  it("envia com Ctrl+Enter", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    await user.type(
      await within(detail).findByRole("textbox", { name: "Pergunta" }),
      "Oi{Control>}{Enter}{/Control}",
    );

    await within(detail).findByText("Resposta do agente.");
    expect(api.writes()).toHaveLength(1);
  });

  it("lista o histórico existente e mostra o erro de um run que falhou", async () => {
    installFakeApi([suporte], { runs: [falhou] });
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });

    expect(await within(detail).findByText("Falhou")).toBeInTheDocument();
    expect(within(detail).getByText("Quem é você?")).toBeInTheDocument();
    expect(
      within(detail).getByText("Falha ao executar o agente: chave inválida."),
    ).toBeInTheDocument();
    expect(within(detail).getByText("1 ms")).toBeInTheDocument();
  });

  it("agente inativo não roda: botão e campo desabilitados com a explicação", async () => {
    const api = installFakeApi([resumo]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Resumo diário/ }));
    const detail = await screen.findByRole("dialog", { name: "Resumo diário" });

    expect(within(detail).getByRole("button", { name: "Rodar agente" })).toBeDisabled();
    expect(within(detail).getByRole("textbox", { name: "Pergunta" })).toBeDisabled();
    expect(within(detail).getByText("Ative o agente para rodá-lo.")).toBeInTheDocument();
    expect(api.writes()).toEqual([]);
  });

  it("agente cron não tem campo de pergunta: roda com o prompt padrão, sem corpo de entrada", async () => {
    const api = installFakeApi([cronAgent]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Relatório diário/ }));
    const detail = await screen.findByRole("dialog", { name: "Relatório diário" });

    expect(within(detail).queryByRole("textbox", { name: "Pergunta" })).not.toBeInTheDocument();
    expect(within(detail).getAllByText("Resuma as vendas de ontem.").length).toBeGreaterThan(0);
    expect(
      await within(detail).findByText(/Rode o agente para ver o resultado/),
    ).toBeInTheDocument();

    await user.click(await within(detail).findByRole("button", { name: "Rodar agente" }));

    expect(await within(detail).findByText("Resposta do agente.")).toBeInTheDocument();
    expect(api.writes()).toEqual([
      { method: "POST", path: `/agents/${cronAgent.id}/runs`, body: {} },
    ]);
  });

  it("agente cron sem prompt padrão (cadastro antigo) pede para editar e não roda", async () => {
    const api = installFakeApi([{ ...cronAgent, defaultPrompt: null }]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Relatório diário/ }));
    const detail = await screen.findByRole("dialog", { name: "Relatório diário" });

    expect(await within(detail).findByText(/ainda não tem prompt padrão/)).toBeInTheDocument();
    expect(within(detail).getByRole("button", { name: "Rodar agente" })).toBeDisabled();
    expect(api.writes()).toEqual([]);
  });

  it("mostra erro ao carregar o histórico e recarrega ao tentar novamente", async () => {
    const api = installFakeApi([suporte], { runs: [falhou], failRuns: true });
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    expect(
      await within(detail).findByText("Não foi possível carregar os runs"),
    ).toBeInTheDocument();

    api.recover();
    await user.click(within(detail).getByRole("button", { name: "Tentar novamente" }));
    expect(await within(detail).findByText("Falhou")).toBeInTheDocument();
  });
});

describe("AgentsPage — prompt padrão do cron", () => {
  it("exige o prompt padrão ao escolher cron e envia no cadastro", async () => {
    const api = installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    await user.type(screen.getByRole("textbox", { name: /Nome/ }), "Diário");
    await user.type(screen.getByRole("textbox", { name: /Instruções/ }), "Resuma.");
    await user.click(screen.getByRole("radio", { name: "Cron" }));
    await user.type(screen.getByRole("textbox", { name: /Agendamento/ }), "0 9 * * 1-5");
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    expect(screen.getByRole("textbox", { name: /Prompt padrão/ })).toBeInvalid();
    expect(api.writes()).toEqual([]);

    await user.type(
      screen.getByRole("textbox", { name: /Prompt padrão/ }),
      "  Resuma as vendas.  ",
    );
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    await screen.findByRole("dialog", { name: "Diário" });
    expect(api.writes()[0]?.body).toMatchObject({
      defaultPrompt: "Resuma as vendas.",
      trigger: { type: "cron", config: { schedule: "0 9 * * 1-5" } },
    });
  });

  it("não mostra nem envia prompt padrão para agente sem cron", async () => {
    const api = installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    expect(screen.queryByRole("textbox", { name: /Prompt padrão/ })).not.toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: /Nome/ }), "Sem cron");
    await user.type(screen.getByRole("textbox", { name: /Instruções/ }), "Faça algo.");
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    await screen.findByRole("dialog", { name: "Sem cron" });
    expect(api.writes()[0]?.body).not.toHaveProperty("defaultPrompt");
  });
});

describe("AgentsPage — trigger agente", () => {
  it("lista só agentes ativos no dropdown, exige a escolha e envia o trigger agent", async () => {
    const api = installFakeApi([suporte, resumo]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    await user.type(screen.getByRole("textbox", { name: /Nome/ }), "Encadeado");
    await user.type(screen.getByRole("textbox", { name: /Instruções/ }), "Passe adiante.");
    await user.click(screen.getByRole("radio", { name: "Agente" }));

    const select = await screen.findByRole("combobox", { name: /Agente de destino/ });
    const options = within(select)
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(["Selecione um agente", "Suporte N1"]);

    await user.click(screen.getByRole("button", { name: "Criar agente" }));
    expect(await screen.findByText("Selecione o agente de destino.")).toBeInTheDocument();
    expect(select).toBeInvalid();
    expect(api.writes()).toEqual([]);

    await user.selectOptions(select, "Suporte N1");
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    await screen.findByRole("dialog", { name: "Encadeado" });
    expect(api.writes()[0]?.body).toMatchObject({
      trigger: { type: "agent", config: { agentId: suporte.id } },
    });
    expect(api.writes()[0]?.body).not.toHaveProperty("defaultPrompt");
  });

  it("avisa quando não há outro agente ativo", async () => {
    installFakeApi([resumo]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    await user.click(screen.getByRole("radio", { name: "Agente" }));

    expect(
      await screen.findByText("Nenhum outro agente ativo. Ative ou crie outro agente."),
    ).toBeInTheDocument();
  });
});

describe("AgentsPage — tool sensível", () => {
  it("mostra o aviso ao marcar uma tool sensível e o esconde ao desmarcar", async () => {
    installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    const command = await screen.findByRole("checkbox", { name: /run_command/ });
    expect(screen.queryByText(/Executa comandos no servidor/)).not.toBeInTheDocument();

    await user.click(command);
    expect(
      screen.getByText("Executa comandos no servidor. Só use com a allowlist revisada."),
    ).toBeInTheDocument();

    await user.click(command);
    expect(screen.queryByText(/Executa comandos no servidor/)).not.toBeInTheDocument();
  });
});

describe("AgentsPage — tools permitidas", () => {
  it("lista o catálogo, começa sem nenhuma marcada e envia as escolhidas no cadastro", async () => {
    const api = installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));
    const temperature = await screen.findByRole("checkbox", { name: /get_temperature/ });
    expect(temperature).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /get_news/ })).not.toBeChecked();
    expect(screen.getByRole("group", { name: /Tools permitidas/ })).toHaveAccessibleDescription(
      /O agente só pode usar as tools marcadas/,
    );

    await user.type(screen.getByRole("textbox", { name: /Nome/ }), "Clima");
    await user.type(screen.getByRole("textbox", { name: /Instruções/ }), "Diga o clima.");
    await user.click(temperature);
    await user.click(screen.getByRole("button", { name: "Criar agente" }));

    const detail = await screen.findByRole("dialog", { name: "Clima" });
    expect(within(detail).getByText("get_temperature")).toBeInTheDocument();
    expect(api.writes()).toEqual([
      {
        method: "POST",
        path: "/agents",
        body: {
          name: "Clima",
          instructions: "Diga o clima.",
          status: "active",
          allowedTools: ["get_temperature"],
        },
      },
    ]);
  });

  it("no detalhe mostra as tools permitidas ou 'Nenhuma'", async () => {
    installFakeApi([{ ...suporte, allowedTools: ["get_temperature"] }, resumo]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    expect(within(detail).getByText("Tools permitidas")).toBeInTheDocument();
    expect(within(detail).getByText("get_temperature")).toBeInTheDocument();
  });

  it("edita marcando e desmarcando e envia só a lista alterada", async () => {
    const api = installFakeApi([{ ...suporte, allowedTools: ["get_temperature"] }]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    await user.click(await screen.findByRole("button", { name: "Editar" }));
    const temperature = await screen.findByRole("checkbox", { name: /get_temperature/ });
    expect(temperature).toBeChecked();

    await user.click(temperature);
    await user.click(screen.getByRole("checkbox", { name: /get_news/ }));
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await waitFor(() =>
      expect(api.writes()).toEqual([
        { method: "PATCH", path: `/agents/${suporte.id}`, body: { allowedTools: ["get_news"] } },
      ]),
    );
  });

  it("mostra erro ao carregar o catálogo e recarrega ao tentar novamente", async () => {
    installFakeApi([], { failTools: true });
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Novo agente" }));

    expect(await screen.findByText("Não foi possível carregar as tools.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
    // O formulário continua utilizável sem o catálogo.
    expect(screen.getByRole("textbox", { name: /Nome/ })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
  });

  it("mantém visível, para desmarcar, uma tool que saiu do catálogo", async () => {
    installFakeApi([{ ...suporte, allowedTools: ["tool_antiga"] }]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    await user.click(await screen.findByRole("button", { name: "Editar" }));

    const stale = await screen.findByRole("checkbox", { name: /tool_antiga/ });
    expect(stale).toBeChecked();
    expect(screen.getByText(/Tool indisponível/)).toBeInTheDocument();
  });
});

describe("AgentsPage — ativar e desativar", () => {
  it("alterna pela lista sem abrir a edição e envia só o status", async () => {
    const api = installFakeApi([suporte, resumo]);
    const user = renderPage();

    const active = await screen.findByRole("switch", { name: /Suporte N1 ativo/ });
    const inactive = screen.getByRole("switch", { name: /Resumo diário ativo/ });
    expect(active).toBeChecked();
    expect(inactive).not.toBeChecked();

    await user.click(active);
    await user.click(inactive);

    await waitFor(() => expect(inactive).toBeChecked());
    expect(active).not.toBeChecked();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.writes()).toEqual([
      { method: "PATCH", path: `/agents/${suporte.id}`, body: { status: "inactive" } },
      { method: "PATCH", path: `/agents/${resumo.id}`, body: { status: "active" } },
    ]);
    // O texto do status acompanha o interruptor.
    expect(screen.getByRole("button", { name: /Suporte N1/ })).toHaveTextContent("Inativo");
    expect(screen.getByRole("button", { name: /Resumo diário/ })).toHaveTextContent("Ativo");
  });

  it("alterna pelo detalhe e o botão de rodar acompanha o status", async () => {
    installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    const toggle = within(detail).getByRole("switch", { name: /Suporte N1 ativo/ });
    expect(toggle).toBeChecked();

    await user.click(toggle);

    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(within(detail).getByText("Ative o agente para rodá-lo.")).toBeInTheDocument();

    await user.click(toggle);
    await waitFor(() => expect(toggle).toBeChecked());
    expect(within(detail).queryByText("Ative o agente para rodá-lo.")).not.toBeInTheDocument();
  });

  it("volta ao estado anterior e avisa quando a API recusa", async () => {
    installFakeApi([suporte], { failPatch: true });
    const user = renderPage({ withToaster: true });

    const toggle = await screen.findByRole("switch", { name: /Suporte N1 ativo/ });
    await user.click(toggle);

    expect(await screen.findByText(/Não foi possível desativar o agente/)).toBeInTheDocument();
    await waitFor(() => expect(toggle).toBeChecked());
    expect(screen.getByRole("button", { name: /Suporte N1/ })).toHaveTextContent("Ativo");
  });
});

describe("AgentsPage — exigir aprovação (spec 0013)", () => {
  it("alterna pela lista sem abrir a edição e envia só requiresApproval", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    const toggle = await screen.findByRole("switch", { name: /Suporte N1 exige aprovação/ });
    expect(toggle).not.toBeChecked();

    await user.click(toggle);

    await waitFor(() => expect(toggle).toBeChecked());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.writes()).toEqual([
      { method: "PATCH", path: `/agents/${suporte.id}`, body: { requiresApproval: true } },
    ]);
    // Mexer na aprovação não mexe no status.
    expect(screen.getByRole("switch", { name: /Suporte N1 ativo/ })).toBeChecked();
  });

  it("alterna pelo detalhe e mostra o valor atual na lista de dados", async () => {
    installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    const toggle = within(detail).getByRole("switch", { name: /Suporte N1 exige aprovação/ });
    expect(toggle).not.toBeChecked();

    await user.click(toggle);

    await waitFor(() => expect(toggle).toBeChecked());
    expect(
      within(detail).getByText("Sim: nenhuma tool executa sem a sua aprovação"),
    ).toBeInTheDocument();
  });

  it("volta ao estado anterior e avisa quando a API recusa", async () => {
    installFakeApi([suporte], { failPatch: true });
    const user = renderPage({ withToaster: true });

    const toggle = await screen.findByRole("switch", { name: /Suporte N1 exige aprovação/ });
    await user.click(toggle);

    expect(await screen.findByText(/Não foi possível exigir a aprovação/)).toBeInTheDocument();
    await waitFor(() => expect(toggle).not.toBeChecked());
  });

  it("cria o agente com aprovação ligada pelo formulário e só manda o campo quando ligado", async () => {
    const api = installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Criar agente" }));
    const form = await screen.findByRole("dialog", { name: "Novo agente" });
    const toggle = within(form).getByRole("switch", { name: "Exigir aprovação" });
    expect(toggle).not.toBeChecked();

    await user.type(within(form).getByLabelText("Nome"), "Revisor");
    await user.type(within(form).getByLabelText("Instruções"), "Revise tudo.");
    await user.click(toggle);
    await user.click(within(form).getByRole("button", { name: "Criar agente" }));

    await waitFor(() => expect(api.writes()).toHaveLength(1));
    expect(api.writes()[0]?.body).toMatchObject({ name: "Revisor", requiresApproval: true });
  });

  it("avisa que a aprovação não tem efeito em agente sem tools liberadas", async () => {
    installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    expect(within(detail).queryByText(/Sem efeito por enquanto/)).not.toBeInTheDocument();
    await user.click(within(detail).getByRole("switch", { name: /Suporte N1 exige aprovação/ }));
    expect(await within(detail).findByText(/Sem efeito por enquanto/)).toBeInTheDocument();
    expect(within(detail).getByText(/não tem tools liberadas/)).toBeInTheDocument();

    await user.click(within(detail).getByRole("button", { name: "Editar" }));
    const form = await screen.findByRole("dialog", { name: "Editar agente" });
    expect(within(form).getByRole("note")).toHaveTextContent(/não tem tools liberadas/);
    // Liberar uma tool tira o aviso na hora.
    await user.click(await within(form).findByRole("checkbox", { name: /get_temperature/ }));
    expect(within(form).queryByRole("note")).not.toBeInTheDocument();
  });

  it("edita só a aprovação e envia apenas esse campo", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    await user.click(await screen.findByRole("button", { name: "Editar" }));
    const form = await screen.findByRole("dialog", { name: "Editar agente" });
    await user.click(within(form).getByRole("switch", { name: "Exigir aprovação" }));
    await user.click(within(form).getByRole("button", { name: "Salvar alterações" }));

    await screen.findByRole("dialog", { name: "Suporte N1" });
    expect(api.writes()).toEqual([
      { method: "PATCH", path: `/agents/${suporte.id}`, body: { requiresApproval: true } },
    ]);
  });
});

describe("AgentsPage — guardrails do agente (spec 0014)", () => {
  it("cria o agente com o modelo-juiz ligado e dados pessoais bloqueados, avisando do custo em tokens", async () => {
    const api = installFakeApi([]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: "Criar agente" }));
    const form = await screen.findByRole("dialog", { name: "Novo agente" });
    const judge = within(form).getByRole("switch", { name: "Verificação por modelo-juiz" });
    expect(judge).not.toBeChecked();
    expect(within(form).getByText(/gasta tokens a mais/)).toBeInTheDocument();
    expect(within(form).getByRole("radio", { name: "Marcar no run" })).toBeChecked();

    await user.type(within(form).getByLabelText("Nome"), "Guardado");
    await user.type(within(form).getByLabelText("Instruções"), "Nunca cite preços.");
    await user.click(judge);
    await user.click(within(form).getByRole("radio", { name: "Bloquear o run" }));
    await user.click(within(form).getByRole("button", { name: "Criar agente" }));

    await waitFor(() => expect(api.writes()).toHaveLength(1));
    expect(api.writes()[0]?.body).toMatchObject({
      name: "Guardado",
      guardrails: { judge: true, pii: "block" },
    });
  });

  it("edita só o tratamento de PII e envia apenas esse campo dentro de guardrails", async () => {
    const api = installFakeApi([suporte]);
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    await user.click(await screen.findByRole("button", { name: "Editar" }));
    const form = await screen.findByRole("dialog", { name: "Editar agente" });
    await user.click(within(form).getByRole("radio", { name: "Ocultar na saída" }));
    await user.click(within(form).getByRole("button", { name: "Salvar alterações" }));

    await screen.findByRole("dialog", { name: "Suporte N1" });
    expect(api.writes()).toEqual([
      { method: "PATCH", path: `/agents/${suporte.id}`, body: { guardrails: { pii: "redact" } } },
    ]);
  });
});

describe("AgentsPage — passos do run", () => {
  const comPassos: Run = {
    ...falhou,
    id: "00000000-0000-4000-8000-000000000902",
    status: "completed",
    output: "Faz 21 °C.",
    error: null,
    durationMs: 1800,
    iterations: 1,
    stopReason: "goal_achieved",
  };
  const detalhe: RunDetail = {
    ...comPassos,
    steps: [
      {
        iteration: 1,
        decision: "final_answer",
        decisionSource: "provider",
        thought: null,
        toolCalls: [],
        observations: [],
        approval: null,
        usage: { inputTokens: 0, outputTokens: 0, estimated: false },
        transitions: [
          { from: "idle", to: "perceiving", at: "2026-12-09T21:00:00.000Z" },
          { from: "perceiving", to: "reasoning", at: "2026-12-09T21:00:00.100Z" },
          { from: "reasoning", to: "completed", at: "2026-12-09T21:00:01.000Z" },
        ],
        startedAt: "2026-12-09T21:00:00.000Z",
        durationMs: 1000,
      },
    ],
  };

  async function openStepsPanel(user: ReturnType<typeof renderPage>) {
    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    const trigger = await within(detail).findByRole("button", { name: /Ver passos do run de/ });
    await user.click(trigger);
    const panel = await screen.findByRole("dialog", { name: "Passos do run" });
    return { detail, trigger, panel };
  }

  it("Esc fecha só o painel de passos, o detalhe do agente segue aberto e o foco volta ao botão", async () => {
    installFakeApi([suporte], { runs: [comPassos], details: { [comPassos.id]: detalhe } });
    const user = renderPage();

    const { trigger, panel } = await openStepsPanel(user);
    expect(await within(panel).findByRole("heading", { name: "Iteração 1" })).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Passos do run" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("dialog", { name: "Suporte N1" })).toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("o botão Fechar do painel de passos não fecha o detalhe do agente", async () => {
    installFakeApi([suporte], { runs: [comPassos], details: { [comPassos.id]: detalhe } });
    const user = renderPage();

    const { panel } = await openStepsPanel(user);
    await user.click(within(panel).getByRole("button", { name: "Fechar" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Passos do run" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("dialog", { name: "Suporte N1" })).toBeInTheDocument();
  });

  it("clicar no fundo do painel de passos fecha só ele", async () => {
    installFakeApi([suporte], { runs: [comPassos], details: { [comPassos.id]: detalhe } });
    const user = renderPage();

    await openStepsPanel(user);
    const overlays = document.querySelectorAll('[data-slot="sheet-overlay"]');
    fireEvent.pointerDown(overlays[overlays.length - 1] as Element);
    fireEvent.click(overlays[overlays.length - 1] as Element);

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Passos do run" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("dialog", { name: "Suporte N1" })).toBeInTheDocument();
  });

  it("run recém-executado abre os passos sem buscar o detalhe, mesmo com a lista revalidada", async () => {
    const api = installFakeApi([suporte], { postSteps: detalhe.steps });
    const user = renderPage();

    await user.click(await screen.findByRole("button", { name: /Suporte N1/ }));
    const detail = await screen.findByRole("dialog", { name: "Suporte N1" });
    await user.type(
      await within(detail).findByRole("textbox", { name: "Pergunta" }),
      "Qual o prazo?",
    );
    await user.click(within(detail).getByRole("button", { name: "Rodar agente" }));

    const trigger = await within(detail).findByRole("button", { name: /Ver passos do run de/ });
    await waitFor(() =>
      expect(
        api.calls.filter((call) => call.method === "GET" && call.path.endsWith("/runs")).length,
      ).toBeGreaterThan(1),
    );
    await user.click(trigger);

    const panel = await screen.findByRole("dialog", { name: "Passos do run" });
    expect(await within(panel).findByRole("heading", { name: "Iteração 1" })).toBeInTheDocument();
    expect(api.calls.some((call) => /\/runs\/[^/]+$/.test(call.path))).toBe(false);
  });
});

describe("AgentsPage — deep-link da visualização 3D (spec 0018, R14)", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("?agentId= abre o detalhe do agente e sai da URL", async () => {
    window.history.replaceState(null, "", `/agents?agentId=${suporte.id}`);
    installFakeApi([suporte, resumo]);
    renderPage();

    expect(await screen.findByRole("dialog", { name: "Suporte N1" })).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("agente inexistente: a lista carrega e aparece um aviso que não bloqueia", async () => {
    window.history.replaceState(null, "", "/agents?agentId=nao-existe");
    installFakeApi([suporte]);
    renderPage({ withToaster: true });

    expect(await screen.findByText(/agente do link não foi encontrado/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Suporte N1/ })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
