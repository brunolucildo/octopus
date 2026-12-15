import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APPROVAL_REASON_MAX_LENGTH,
  runDetailSchema,
  runSchema,
  runStepSchema,
  stopReasonLabel,
  type Run,
  type RunDetail,
  type RunStep,
} from "../types";
import type { Agent } from "@/features/agents/types";
import { RunAgentCard } from "./run-agent-card";
import { RunsList } from "./runs-list";

const AGENT_ID = "00000000-0000-4000-8000-000000000001";
const RUN_ID = "00000000-0000-4000-8000-000000000901";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const pendingStep: RunStep = {
  iteration: 1,
  decision: "tool_calls",
  decisionSource: "provider",
  thought: "Vou consultar o clima.",
  toolCalls: [
    { id: "c1", toolId: "get_temperature", input: '{"latitude":-23.5,"longitude":-46.6}' },
    { id: "c2", toolId: "run_command", input: '{"command":"ls"}' },
  ],
  observations: [],
  usage: { inputTokens: 0, outputTokens: 0, estimated: false },
  approval: {
    status: "pending",
    requestedAt: "2026-12-10T10:00:01.000Z",
    decidedAt: null,
    reason: null,
    decidedByUserId: null,
  },
  transitions: [
    { from: "idle", to: "perceiving", at: "2026-12-10T10:00:00.000Z" },
    { from: "perceiving", to: "reasoning", at: "2026-12-10T10:00:00.100Z" },
    { from: "reasoning", to: "awaiting_approval", at: "2026-12-10T10:00:01.000Z" },
  ],
  startedAt: "2026-12-10T10:00:00.000Z",
  durationMs: 1000,
};

const pendingRun: Run = {
  id: RUN_ID,
  agentId: AGENT_ID,
  origin: "manual",
  triggeredByRunId: null,
  status: "awaiting_approval",
  input: "Quanto faz em São Paulo?",
  output: null,
  error: null,
  durationMs: 1000,
  model: "gpt-4.1-mini",
  temperature: 0.7,
  startedAt: "2026-12-10T10:00:00.000Z",
  goal: "Quanto faz em São Paulo?",
  iterations: 1,
  stopReason: null,
  requiresApproval: true,
  usageTotal: { inputTokens: 0, outputTokens: 0, estimated: false },
  guardrailEvents: [],
};

const TOOLS = [
  { id: "get_temperature", description: "Busca a temperatura atual de uma coordenada." },
  { id: "run_command", description: "Executa um comando no servidor.", sensitive: true },
];

type Calls = { method: string; path: string; body: unknown }[];

/** `fetch` falso: lista, detalhe, catálogo de tools e as decisões (aprovar/rejeitar). */
function installApi(options: {
  decision?: (kind: "approve" | "reject", body: unknown) => Response;
  list?: Run[];
  detail?: RunDetail;
}) {
  const calls: Calls = [];
  let list = options.list ?? [pendingRun];
  let detail = options.detail ?? { ...pendingRun, steps: [pendingStep] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const { pathname } = new URL(url);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, path: pathname, body });
      if (pathname === "/tools") return json(TOOLS);
      const decision = /\/runs\/[^/]+\/(approve|reject)$/.exec(pathname);
      if (decision !== null && method === "POST") {
        const kind = decision[1] as "approve" | "reject";
        const response = options.decision?.(kind, body) ?? json({ ...detail, status: "completed" });
        // O servidor guarda o desfecho: a revalidação que o app faz em seguida devolve o mesmo.
        if (response.ok) {
          detail = runDetailSchema.parse(await response.clone().json());
          list = list.map((run) => (run.id === detail.id ? runSchema.parse(detail) : run));
        }
        return response;
      }
      if (/\/runs\/[^/]+$/.test(pathname)) return json(detail);
      return json(list);
    }),
  );
  return calls;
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

async function openReview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /Revisar o run de/ }));
  const dialog = await screen.findByRole("dialog", { name: "Passos do run" });
  const panel = await within(dialog).findByRole("region", { name: "Revisão pendente" });
  return { dialog, panel };
}

function completedDetail(): RunDetail {
  return {
    ...pendingRun,
    status: "completed",
    output: "Faz 21 °C.",
    stopReason: "goal_achieved",
    steps: [
      {
        ...pendingStep,
        observations: [
          { toolCallId: "c1", toolId: "get_temperature", ok: true, content: '{"temperature":21}' },
          { toolCallId: "c2", toolId: "run_command", ok: true, content: "ok" },
        ],
        approval: {
          status: "approved",
          requestedAt: "2026-12-10T10:00:01.000Z",
          decidedAt: "2026-12-10T10:00:05.000Z",
          reason: null,
          decidedByUserId: null,
        },
      },
    ],
  };
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("contrato — aprovação (spec 0013)", () => {
  it("lê runs e passos de uma API sem os campos novos", () => {
    const { requiresApproval: _drop, ...legacyRun } = pendingRun;
    const { approval: _approval, ...legacyStep } = pendingStep;
    expect(
      runSchema.parse({ ...legacyRun, status: "completed", stopReason: "goal_achieved" })
        .requiresApproval,
    ).toBe(false);
    expect(runStepSchema.parse(legacyStep).approval).toBeNull();
    expect(runDetailSchema.parse({ ...pendingRun, steps: [pendingStep] }).stopReason).toBeNull();
  });

  it("não inventa motivo de parada para run que ainda não parou", () => {
    expect(stopReasonLabel(null)).toBe("—");
    expect(stopReasonLabel("rejected")).toBe("Rejeitado");
    expect(stopReasonLabel("approval_expired")).toBe("Aprovação expirada");
    expect(stopReasonLabel("interrupted")).toBe("Interrompido");
  });
});

describe("RunsList — run aguardando aprovação", () => {
  it("mostra o estado em texto, sem tratar como erro, e oferece Revisar", async () => {
    installApi({});
    renderList();

    expect(await screen.findByText("Aguardando aprovação")).toBeInTheDocument();
    expect(screen.getByText("1 iteração · —")).toBeInTheDocument();
    expect(screen.getByText(/aguarda a sua aprovação antes de executar/)).toBeInTheDocument();
    expect(screen.queryByText("Erro")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ver passos/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Revisar o run de/ })).toBeInTheDocument();
  });
});

describe("RunApprovalPanel — revisão", () => {
  it("mostra cada tool proposta com descrição, aviso de sensível e entrada, sem resultado", async () => {
    installApi({});
    const user = renderList();
    const { panel } = await openReview(user);

    expect(within(panel).getByText(/quer executar 2 tools/)).toBeInTheDocument();
    expect(within(panel).getByText("get_temperature")).toBeInTheDocument();
    expect(
      within(panel).getByText("Busca a temperatura atual de uma coordenada."),
    ).toBeInTheDocument();
    expect(within(panel).getByText("run_command")).toBeInTheDocument();
    expect(within(panel).getByText("Sensível")).toBeInTheDocument();
    expect(within(panel).getByText('{"command":"ls"}')).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Aprovar e executar" })).toBeEnabled();
    expect(within(panel).getByRole("button", { name: "Rejeitar" })).toBeEnabled();
    // No histórico do passo, a tool pendente não tem resultado.
    expect(screen.getAllByText("Aguardando aprovação: ainda não executou.").length).toBe(2);
  });

  it("aprovar chama a API, encerra a revisão e mostra o run concluído", async () => {
    const calls = installApi({ decision: () => json(completedDetail()) });
    const user = renderList();
    const { dialog, panel } = await openReview(user);

    await user.click(within(panel).getByRole("button", { name: "Aprovar e executar" }));

    await waitFor(() =>
      expect(
        within(dialog).queryByRole("region", { name: "Revisão pendente" }),
      ).not.toBeInTheDocument(),
    );
    const approve = calls.find((call) => call.path.endsWith("/approve"));
    expect(approve?.method).toBe("POST");
    expect(approve?.path).toBe(`/agents/${AGENT_ID}/runs/${RUN_ID}/approve`);
    expect(within(dialog).getByText("Concluído")).toBeInTheDocument();
    expect(within(dialog).getByText("Objetivo alcançado")).toBeInTheDocument();
    expect(within(dialog).getByText("Aprovado")).toBeInTheDocument();
  });

  it("rejeitar sem motivo manda corpo vazio e o run termina como falho", async () => {
    const calls = installApi({
      decision: () =>
        json({
          ...pendingRun,
          status: "failed",
          error: "Execução rejeitada.",
          stopReason: "rejected",
          steps: [
            {
              ...pendingStep,
              approval: {
                status: "rejected",
                requestedAt: "2026-12-10T10:00:01.000Z",
                decidedAt: "2026-12-10T10:00:04.000Z",
                reason: null,
              },
            },
          ],
        }),
    });
    const user = renderList();
    const { dialog, panel } = await openReview(user);

    await user.click(within(panel).getByRole("button", { name: "Rejeitar" }));

    await waitFor(() => expect(within(dialog).getByText("Falhou")).toBeInTheDocument());
    expect(calls.find((call) => call.path.endsWith("/reject"))?.body).toEqual({});
    expect(within(dialog).getByText("Rejeitado", { selector: "dd" })).toBeInTheDocument();
    expect(within(dialog).getByText("Execução rejeitada.")).toBeInTheDocument();
    // Uma linha por tool do passo: nenhuma executou.
    expect(
      within(dialog).getAllByText("Não executada: a aprovação não foi concedida."),
    ).toHaveLength(2);
  });

  it("rejeitar com motivo envia o texto aparado", async () => {
    const calls = installApi({
      decision: () =>
        json({
          ...pendingRun,
          status: "failed",
          error: "x",
          stopReason: "rejected",
          steps: [pendingStep],
        }),
    });
    const user = renderList();
    const { panel } = await openReview(user);

    await user.type(within(panel).getByLabelText(/Motivo da rejeição/), "  Comando perigoso  ");
    await user.click(within(panel).getByRole("button", { name: "Rejeitar" }));

    await waitFor(() =>
      expect(calls.find((call) => call.path.endsWith("/reject"))?.body).toEqual({
        reason: "Comando perigoso",
      }),
    );
  });

  it("motivo acima do limite não chama a API", async () => {
    const calls = installApi({});
    const user = renderList();
    const { panel } = await openReview(user);

    const field = within(panel).getByLabelText(/Motivo da rejeição/);
    await user.click(field);
    await user.paste("a".repeat(APPROVAL_REASON_MAX_LENGTH + 1));
    await user.click(within(panel).getByRole("button", { name: "Rejeitar" }));

    expect(
      await within(panel).findByText(
        `O motivo deve ter no máximo ${APPROVAL_REASON_MAX_LENGTH} caracteres.`,
      ),
    ).toBeInTheDocument();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(calls.some((call) => call.path.endsWith("/reject"))).toBe(false);
  });

  it("409 mostra a mensagem da API, mantém o painel e revalida o run", async () => {
    const calls = installApi({
      decision: () =>
        json({ message: "Este run não está aguardando aprovação.", statusCode: 409 }, 409),
    });
    const user = renderList();
    const { panel } = await openReview(user);

    await user.click(within(panel).getByRole("button", { name: "Aprovar e executar" }));

    const alert = await within(panel).findByRole("alert");
    expect(alert).toHaveTextContent("Este run não está aguardando aprovação.");
    expect(within(panel).getByRole("button", { name: "Aprovar e executar" })).toBeEnabled();
    await waitFor(() =>
      expect(
        calls.filter((call) => call.method === "GET" && call.path === `/agents/${AGENT_ID}/runs`)
          .length,
      ).toBeGreaterThan(1),
    );
  });

  it("desabilita as duas decisões enquanto a aprovação executa", async () => {
    let release: (response: Response) => void = () => undefined;
    installApi({
      decision: () => {
        throw new Error("não usado");
      },
    });
    const original = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith("/approve")) {
          return new Promise<Response>((resolve) => {
            release = resolve;
          });
        }
        return original(input, init);
      }),
    );
    const user = renderList();
    const { panel } = await openReview(user);

    await user.click(within(panel).getByRole("button", { name: "Aprovar e executar" }));

    expect(await within(panel).findByRole("button", { name: "Executando…" })).toBeDisabled();
    expect(within(panel).getByRole("button", { name: "Rejeitar" })).toBeDisabled();
    expect(within(panel).getByText("Executando o que foi aprovado…")).toBeInTheDocument();
    release(json(completedDetail()));
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Revisão pendente" })).not.toBeInTheDocument(),
    );
  });
});

describe("RunAgentCard — run que pausa para aprovação", () => {
  const agent: Agent = {
    id: AGENT_ID,
    name: "Suporte",
    description: null,
    instructions: "Responda.",
    model: "gpt-4.1-mini",
    temperature: 0.7,
    executionMode: "loop",
    defaultPrompt: null,
    allowedTools: ["get_temperature"],
    requiresApproval: true,
    guardrails: { judge: false, pii: "flag" },
    trigger: null,
    status: "active",
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
  };

  it("avisa que aguarda aprovação, limpa a pergunta e não conta como falha", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ ...pendingRun, steps: [pendingStep] }, 201)),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <RunAgentCard agent={agent} />
      </QueryClientProvider>,
    );
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Pergunta"), "Quanto faz em São Paulo?");
    await user.click(screen.getByRole("button", { name: "Rodar agente" }));

    expect(
      await screen.findByText(/O agente propôs executar 2 tools e aguarda a sua aprovação/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Pergunta")).toHaveValue("");
    expect(screen.queryByText(/O run falhou/)).not.toBeInTheDocument();
    expect(queryClient.getQueryData(["run-detail", AGENT_ID, RUN_ID])).toMatchObject({
      status: "awaiting_approval",
    });
  });
});
