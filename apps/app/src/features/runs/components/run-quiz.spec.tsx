import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, RunDetail } from "../types";
import { RunsList } from "./runs-list";

const AGENT_ID = "00000000-0000-4000-8000-000000000001";

const QUESTIONS_OUTPUT =
  "Preciso saber mais:\n\n1. Quais são seus **interesses**?\n2. Qual é a sua formação?\n3. Você prefere estabilidade?";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "00000000-0000-4000-8000-000000000901",
    agentId: AGENT_ID,
    origin: "manual",
    triggeredByRunId: null,
    status: "completed",
    input: "Quero saber em qual carreira seguir?",
    output: QUESTIONS_OUTPUT,
    error: null,
    durationMs: 1800,
    model: "gpt-4.1-mini",
    temperature: 1,
    startedAt: "2026-12-10T10:00:00.000Z",
    goal: "Quero saber em qual carreira seguir?",
    iterations: 1,
    stopReason: "goal_achieved",
    requiresApproval: false,
    usageTotal: { inputTokens: 0, outputTokens: 0, estimated: false },
    guardrailEvents: [],
    ...overrides,
  };
}

/** `fetch` falso: GET lista os runs; POST registra o corpo e devolve o run criado. */
function installApi(runs: Run[], reply: () => Response = () => json(created(), 201)) {
  const posts: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const { pathname } = new URL(url);
      if (init?.method === "POST" && pathname === `/agents/${AGENT_ID}/runs`) {
        posts.push(JSON.parse(typeof init.body === "string" ? init.body : "{}"));
        return reply();
      }
      return json(runs);
    }),
  );
  return { posts };
}

function created(overrides: Partial<RunDetail> = {}): RunDetail {
  return {
    ...makeRun({ id: "00000000-0000-4000-8000-000000000902", output: "Recomendo tecnologia." }),
    steps: [],
    ...overrides,
  };
}

function renderList(isCron = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RunsList agentId={AGENT_ID} isCron={isCron} />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe("Quiz de perguntas do agente", () => {
  it("toma o lugar da saída do último run concluído quando ela tem perguntas em lista", async () => {
    installApi([
      makeRun({ id: "r-1" }),
      makeRun({ id: "r-2" }),
      makeRun({ id: "r-3", output: "Faz 21 °C." }),
    ]);
    renderList();

    const quiz = await screen.findByRole("region", { name: "Perguntas do agente" });
    expect(
      within(quiz).getByRole("heading", { name: "Quais são seus interesses?" }),
    ).toBeInTheDocument();
    // Só o mais recente tem quiz; os demais mostram a saída normal.
    expect(screen.getAllByRole("region", { name: "Perguntas do agente" })).toHaveLength(1);
    expect(screen.getAllByLabelText("Saída")).toHaveLength(2);
  });

  it("não aparece quando a saída não tem perguntas em lista", async () => {
    installApi([makeRun({ output: "Faz 21 °C." })]);
    renderList();
    await screen.findByLabelText("Saída");
    expect(screen.queryByRole("region", { name: "Perguntas do agente" })).toBeNull();
  });

  it("não oferece o quiz para agente cron (a API recusa entrada)", async () => {
    installApi([makeRun()]);
    renderList(true);

    expect(await screen.findByLabelText("Saída")).toHaveTextContent("Preciso saber mais");
    expect(screen.queryByRole("region", { name: "Perguntas do agente" })).toBeNull();
  });

  it("deixa ver a saída original e voltar ao quiz", async () => {
    installApi([makeRun()]);
    const user = renderList();

    await screen.findByRole("region", { name: "Perguntas do agente" });
    await user.click(screen.getByRole("button", { name: "Ver saída do agente" }));
    expect(screen.getByLabelText("Saída")).toHaveTextContent("Preciso saber mais");
    expect(screen.queryByRole("region", { name: "Perguntas do agente" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Voltar ao quiz" }));
    expect(screen.getByRole("region", { name: "Perguntas do agente" })).toBeInTheDocument();
  });

  it("responde uma pergunta por vez, navega e envia tudo como novo run", async () => {
    const api = installApi([makeRun()]);
    const user = renderList();

    const quiz = await screen.findByRole("region", { name: "Perguntas do agente" });
    expect(within(quiz).getByText("Pergunta 1 de 3")).toBeInTheDocument();
    expect(within(quiz).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");

    await user.type(within(quiz).getByRole("textbox"), "Tecnologia");
    expect(within(quiz).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    await user.click(within(quiz).getByRole("button", { name: "Próxima" }));

    expect(within(quiz).getByText("Pergunta 2 de 3")).toBeInTheDocument();
    expect(within(quiz).getByRole("textbox")).toHaveFocus();
    // Pula a 2ª; volta e a resposta da 1ª continua lá.
    await user.click(within(quiz).getByRole("button", { name: "Próxima" }));
    await user.click(within(quiz).getByRole("button", { name: "Anterior" }));
    await user.click(within(quiz).getByRole("button", { name: "Anterior" }));
    expect(within(quiz).getByRole("textbox")).toHaveValue("Tecnologia");

    await user.click(within(quiz).getByRole("button", { name: /Pergunta 3/ }));
    await user.click(within(quiz).getByRole("button", { name: "Enviar respostas" }));

    await waitFor(() => expect(api.posts).toHaveLength(1));
    const body = api.posts[0] as { input: string };
    expect(body.input).toContain("> Quero saber em qual carreira seguir?");
    expect(body.input).toContain("**1. Quais são seus interesses?**\nTecnologia");
    expect(body.input).toContain("**2. Qual é a sua formação?**\n(sem resposta)");
  });

  it("não envia sem nenhuma resposta e mostra o erro", async () => {
    const api = installApi([makeRun({ output: "1. Só uma pergunta?" })]);
    const user = renderList();

    const quiz = await screen.findByRole("region", { name: "Perguntas do agente" });
    await user.click(within(quiz).getByRole("button", { name: "Enviar respostas" }));

    expect(await within(quiz).findByRole("alert")).toHaveTextContent(
      "Responda ao menos uma pergunta",
    );
    expect(api.posts).toEqual([]);
  });

  it("mantém as respostas e avisa quando a API recusa o envio", async () => {
    installApi([makeRun({ output: "1. Só uma pergunta?" })], () =>
      json({ message: "O agente está inativo.", statusCode: 409 }, 409),
    );
    const user = renderList();

    const quiz = await screen.findByRole("region", { name: "Perguntas do agente" });
    await user.type(within(quiz).getByRole("textbox"), "Resposta");
    await user.click(within(quiz).getByRole("button", { name: "Enviar respostas" }));

    expect(await within(quiz).findByRole("alert")).toHaveTextContent("O agente está inativo.");
    expect(within(quiz).getByRole("textbox")).toHaveValue("Resposta");
  });
});
