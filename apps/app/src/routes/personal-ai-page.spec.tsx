import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/app";

type Call = { path: string; method: string; body: unknown };

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function sse(events: Array<[string, unknown]>) {
  const text = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
  return new Response(text, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

type State = {
  consent: boolean;
  conversations: Array<{ id: string; title: string; createdAt: string; updatedAt: string }>;
  detail: unknown;
  memories: Array<{ id: string; kind: string; content: string; confidence: number; updatedAt: string }>;
  chat: Array<() => Response>;
  audio: Array<() => Response>;
  decisions: Array<() => Response>;
  calls: Call[];
};

let state: State;
let play: ReturnType<typeof vi.fn<() => Promise<void>>>;

function installFakeApi() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url).pathname;
      const method = init?.method ?? "GET";
      const body = init?.body instanceof FormData ? init.body : typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      state.calls.push({ path, method, body });

      if (path === "/personal-ai/consent" && method === "GET") return json({ accepted: state.consent, acceptedAt: state.consent ? "2026-12-17T10:00:00Z" : null });
      if (path === "/personal-ai/consent" && method === "POST") {
        state.consent = true;
        return json({ accepted: true, acceptedAt: "2026-12-17T10:00:00Z" });
      }
      if (path === "/personal-ai/conversations" && method === "GET") return json(state.conversations);
      if (/^\/personal-ai\/conversations\/[^/]+$/.test(path) && method === "GET") return json(state.detail);
      if (/^\/personal-ai\/conversations\/[^/]+$/.test(path) && method === "DELETE") {
        state.conversations = [];
        return new Response(null, { status: 204 });
      }
      if (path === "/personal-ai/memories" && method === "GET") return json(state.memories);
      if (path === "/personal-ai/knowledge" && method === "GET") return json([]);
      if (/^\/personal-ai\/memories\/[^/]+$/.test(path) && method === "DELETE") {
        state.memories = [];
        return new Response(null, { status: 204 });
      }
      if (path === "/personal-ai/chat" && method === "POST") {
        const next = state.chat.shift();
        if (next === undefined) throw new Error("resposta de /personal-ai/chat não programada");
        return next();
      }
      if (path === "/personal-ai/chat/audio" && method === "POST") {
        const next = state.audio.shift();
        if (next === undefined) throw new Error("resposta de /personal-ai/chat/audio não programada");
        return next();
      }
      if (/^\/personal-ai\/approvals\/[^/]+\/(approve|reject)$/.test(path)) {
        const next = state.decisions.shift();
        if (next === undefined) throw new Error("decisão não programada");
        return next();
      }
      return json({ message: "não mapeado" }, 404);
    }),
  );
}

function renderPage() {
  window.history.replaceState(null, "", "/personal-ai");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

const message = () => screen.getByRole("textbox", { name: "Mensagem" });

// --- Gravação simulada -------------------------------------------------------------------------------------------
class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = [];
  static isTypeSupported = () => true;
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(readonly stream: MediaStream) {
    FakeMediaRecorder.instances.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3])], { type: "audio/webm" }) });
    this.onstop?.();
  }
}

function stubMicrophone(outcome: "granted" | DOMException = "granted") {
  const track = { stop: vi.fn() };
  const getUserMedia = vi.fn(async () => {
    if (outcome !== "granted") throw outcome;
    return { getTracks: () => [track] } as unknown as MediaStream;
  });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  return { track, getUserMedia };
}

beforeEach(() => {
  state = {
    consent: true,
    conversations: [],
    detail: null,
    memories: [],
    chat: [],
    audio: [],
    decisions: [],
    calls: [],
  };
  FakeMediaRecorder.instances = [];
  installFakeApi();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:fake"), revokeObjectURL: vi.fn() }));
  play = vi.fn(() => Promise.resolve());
  HTMLMediaElement.prototype.play = play;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
  Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
});

describe("tela /personal-ai (spec 0022)", () => {
  it("tem identidade própria: sem cabeçalho da plataforma, com saudação, sugestões e saída discreta (R17)", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: /Olá\. Em que posso ajudar/ })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Principal" })).not.toBeInTheDocument();
    expect(document.title).toBe("Personal AI");
    expect(screen.getAllByRole("button", { name: /Crie uma tabela|Pesquise na web|Lembre que/ })).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Sair do Personal AI" })).toHaveAttribute("href", "/");
    expect(await screen.findByText("Nenhuma conversa ainda.")).toBeInTheDocument();
  });

  it("exige o aviso de privacidade no primeiro uso e o registra (R23)", async () => {
    state.consent = false;
    const user = userEvent.setup();
    renderPage();

    const dialog = await screen.findByRole("dialog", { name: "Antes de começar" });
    expect(dialog).toHaveTextContent("OpenAI");
    await user.click(within(dialog).getByRole("button", { name: "Entendi" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(state.calls.some((call) => call.path === "/personal-ai/consent" && call.method === "POST")).toBe(true);
  });

  it("envia com Enter, recebe o texto em streaming e mantém Shift+Enter como quebra de linha (R3, R18, R19)", async () => {
    state.chat.push(() =>
      sse([
        ["meta", { conversationId: "c1" }],
        ["delta", { text: "Claro! " }],
        ["delta", { text: "Aqui está." }],
        ["done", { conversationId: "c1", messageId: "m1", status: "completed" }],
      ]),
    );
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: /Olá/ });

    await user.type(message(), "primeira linha{Shift>}{Enter}{/Shift}segunda");
    expect(message()).toHaveValue("primeira linha\nsegunda");
    await user.keyboard("{Enter}");

    const log = await screen.findByRole("log", { name: "Conversa" });
    await waitFor(() => expect(within(log).getByText("Claro! Aqui está.")).toBeInTheDocument());
    expect(within(log).getByText(/primeira linha/)).toBeInTheDocument();
    expect(message()).toHaveValue("");
    expect(state.calls.find((call) => call.path === "/personal-ai/chat")?.body).toEqual({ message: "primeira linha\nsegunda" });
  });

  it("recusa antes do stream mantém o texto no campo e mostra a mensagem (spec §5, Erro)", async () => {
    state.chat.push(() => json({ message: "Muitos runs em pouco tempo." }, 429, { "Retry-After": "7" }));
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: /Olá/ });

    await user.type(message(), "oi");
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent("Tente novamente em 7 s");
    expect(message()).toHaveValue("oi");
    expect(screen.queryByRole("log")?.querySelectorAll("li")).toHaveLength(0);
  });

  it("evento error preserva o que chegou e sinaliza a falha", async () => {
    state.chat.push(() => sse([["meta", { conversationId: "c1" }], ["delta", { text: "Parcial" }], ["error", { message: "Falhou no meio." }]]));
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: /Olá/ });
    await user.type(message(), "oi{Enter}");

    const log = await screen.findByRole("log", { name: "Conversa" });
    expect(await within(log).findByText("Parcial")).toBeInTheDocument();
    expect(within(log).getByRole("alert")).toHaveTextContent("Falhou no meio.");
  });

  it("operação destrutiva mostra o cartão; aprovar retoma o turno em SSE (R8)", async () => {
    state.chat.push(() =>
      sse([
        ["meta", { conversationId: "c1" }],
        ["delta", { text: "Vou apagar a tabela." }],
        ["approval_required", { approvalId: "a1", sql: "DROP TABLE despesas", summary: "apagar a tabela despesas", expiresAt: "2026-12-17T11:00:00Z" }],
        ["done", { conversationId: "c1", messageId: "m1", status: "awaiting_approval" }],
      ]),
    );
    state.decisions.push(() =>
      sse([["meta", { conversationId: "c1" }], ["delta", { text: "Tabela apagada." }], ["done", { conversationId: "c1", messageId: "m2", status: "completed" }]]),
    );
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: /Olá/ });
    await user.type(message(), "apague a tabela despesas{Enter}");

    const card = await screen.findByRole("region", { name: /Confirmação necessária/ });
    expect(within(card).getByLabelText("Instrução SQL proposta")).toHaveTextContent("DROP TABLE despesas");
    await user.click(within(card).getByRole("button", { name: "Aprovar e executar" }));

    expect(await screen.findByText("Tabela apagada.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("region", { name: /Confirmação necessária/ })).not.toBeInTheDocument());
    expect(state.calls.some((call) => call.path === "/personal-ai/approvals/a1/approve")).toBe(true);
  });

  it("recusar chama reject e some com o cartão", async () => {
    state.chat.push(() =>
      sse([
        ["meta", { conversationId: "c1" }],
        ["approval_required", { approvalId: "a2", sql: "TRUNCATE gastos", summary: "esvaziar gastos", expiresAt: "2026-12-17T11:00:00Z" }],
        ["done", { conversationId: "c1", messageId: "m1", status: "awaiting_approval" }],
      ]),
    );
    state.decisions.push(() => sse([["meta", { conversationId: "c1" }], ["delta", { text: "Cancelado." }], ["done", { conversationId: "c1", messageId: "m2", status: "completed" }]]));
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: /Olá/ });
    await user.type(message(), "esvazie gastos{Enter}");
    const card = await screen.findByRole("region", { name: /Confirmação necessária/ });
    await user.click(within(card).getByRole("button", { name: "Recusar" }));
    expect(await screen.findByText("Cancelado.")).toBeInTheDocument();
    expect(state.calls.some((call) => call.path === "/personal-ai/approvals/a2/reject")).toBe(true);
  });

  it("retoma uma conversa do histórico com a aprovação pendente reapresentada (R13, R8)", async () => {
    state.conversations = [{ id: "c9", title: "Despesas do mês", createdAt: "2026-12-16T10:00:00Z", updatedAt: "2026-12-16T11:00:00Z" }];
    state.detail = {
      conversation: state.conversations[0],
      messages: [
        { id: "u", role: "user", mode: "text", content: "apague gastos", createdAt: "2026-12-16T10:00:00Z" },
        { id: "a", role: "assistant", mode: "text", content: "Aguardo sua aprovação.", createdAt: "2026-12-16T10:00:01Z" },
      ],
      pendingApprovals: [{ approvalId: "a9", sql: "DROP TABLE gastos", summary: "apagar a tabela gastos", expiresAt: "2026-12-17T11:00:00Z", mode: "text" }],
    };
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /^Despesas do mês/ }));

    expect(await screen.findByText("Aguardo sua aprovação.")).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: /Confirmação necessária/ })).toHaveTextContent("DROP TABLE gastos");
  });

  it("apaga uma conversa só após confirmar e avisa que o aprendizado permanece (R13)", async () => {
    state.conversations = [{ id: "c9", title: "Despesas do mês", createdAt: "2026-12-16T10:00:00Z", updatedAt: "2026-12-16T11:00:00Z" }];
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Apagar a conversa Despesas do mês" }));

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("continua guardado"));
    await waitFor(() => expect(state.calls.some((call) => call.method === "DELETE" && call.path === "/personal-ai/conversations/c9")).toBe(true));
  });

  describe("voz (R4, R18, R19, R20)", () => {
    it("grava, mostra o estado, para e envia; exibe a transcrição, o texto e o player", async () => {
      stubMicrophone();
      state.audio.push(() =>
        json({
          conversationId: "c1",
          messageId: "m1",
          status: "completed",
          userTranscript: "Qual é a minha agenda?",
          text: "Você tem uma reunião às 10h.",
          audio: { mimeType: "audio/mpeg", base64: btoa("abc") },
          approvals: [],
        }),
      );
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: /Olá/ });

      await user.click(screen.getByRole("button", { name: "Gravar mensagem de voz" }));
      const group = await screen.findByRole("group", { name: "Gravando áudio" });
      expect(group).toHaveTextContent("0:00 / 2:00");
      await user.click(within(group).getByRole("button", { name: /Parar e enviar/ }));

      const log = await screen.findByRole("log", { name: "Conversa" });
      expect(await within(log).findByText("Qual é a minha agenda?")).toBeInTheDocument();
      expect(within(log).getByText("Você tem uma reunião às 10h.")).toBeInTheDocument();
      expect(within(log).getByLabelText("Resposta em áudio")).toHaveAttribute("src", "blob:fake");
      expect(play).toHaveBeenCalled();
      const sent = state.calls.find((call) => call.path === "/personal-ai/chat/audio")?.body;
      expect(sent).toBeInstanceOf(FormData);
      expect((sent as FormData).get("file")).toBeInstanceOf(Blob);
    });

    it("cancelar descarta a gravação sem enviar e libera o microfone", async () => {
      const mic = stubMicrophone();
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: /Olá/ });

      await user.click(screen.getByRole("button", { name: "Gravar mensagem de voz" }));
      const group = await screen.findByRole("group", { name: "Gravando áudio" });
      await user.click(within(group).getByRole("button", { name: /Cancelar/ }));

      await waitFor(() => expect(screen.queryByRole("group", { name: "Gravando áudio" })).not.toBeInTheDocument());
      expect(mic.track.stop).toHaveBeenCalled();
      expect(state.calls.some((call) => call.path === "/personal-ai/chat/audio")).toBe(false);
    });

    it("Alt+M inicia e envia; Escape cancela (atalhos de teclado)", async () => {
      stubMicrophone();
      renderPage();
      await screen.findByRole("heading", { name: /Olá/ });

      fireEvent.keyDown(window, { key: "m", altKey: true });
      await screen.findByRole("group", { name: "Gravando áudio" });
      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("group", { name: "Gravando áudio" })).not.toBeInTheDocument());
    });

    it("permissão negada mostra mensagem clara e mantém o texto funcional", async () => {
      stubMicrophone(new DOMException("negado", "NotAllowedError"));
      state.chat.push(() => sse([["meta", { conversationId: "c1" }], ["delta", { text: "Ok." }], ["done", { conversationId: "c1", messageId: "m", status: "completed" }]]));
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: /Olá/ });

      await user.click(screen.getByRole("button", { name: "Gravar mensagem de voz" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Permissão do microfone negada");

      await user.type(message(), "oi{Enter}");
      expect(await screen.findByText("Ok.")).toBeInTheDocument();
    });

    it("sem MediaRecorder o botão fica desabilitado e o texto segue", async () => {
      Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
      vi.stubGlobal("MediaRecorder", undefined);
      renderPage();
      await screen.findByRole("heading", { name: /Olá/ });
      expect(screen.getByRole("button", { name: "Gravar mensagem de voz" })).toBeDisabled();
      expect(message()).toBeEnabled();
    });

    it("recusa da API guarda a gravação para reenviar (spec §5)", async () => {
      stubMicrophone();
      state.audio.push(() => json({ message: "O áudio excede 10 MiB." }, 413));
      state.audio.push(() =>
        json({ conversationId: "c1", messageId: "m1", status: "completed", userTranscript: "oi", text: "Olá.", audio: null, warning: "Não foi possível gerar o áudio agora. Leia o texto na tela.", approvals: [] }),
      );
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: /Olá/ });
      await user.click(screen.getByRole("button", { name: "Gravar mensagem de voz" }));
      await user.click(within(await screen.findByRole("group", { name: "Gravando áudio" })).getByRole("button", { name: /Parar e enviar/ }));

      expect(await screen.findByText(/O áudio excede 10 MiB/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Reenviar gravação" }));
      expect(await screen.findByText("Olá.")).toBeInTheDocument();
      expect(screen.getByText(/Leia o texto na tela/)).toBeInTheDocument();
    });

    it("turno de voz pausado por aprovação retoma por JSON com o áudio da resposta", async () => {
      stubMicrophone();
      state.audio.push(() =>
        json({
          conversationId: "c1",
          messageId: "m1",
          status: "awaiting_approval",
          userTranscript: "apague a tabela",
          text: "Preciso da sua aprovação.",
          audio: null,
          approvals: [{ approvalId: "av", sql: "DROP TABLE x", summary: "apagar x", expiresAt: "2026-12-17T11:00:00Z" }],
        }),
      );
      state.decisions.push(() =>
        json({ conversationId: "c1", messageId: "m2", status: "completed", userTranscript: null, text: "Apaguei.", audio: { mimeType: "audio/mpeg", base64: btoa("zz") }, approvals: [] }),
      );
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: /Olá/ });
      await user.click(screen.getByRole("button", { name: "Gravar mensagem de voz" }));
      await user.click(within(await screen.findByRole("group", { name: "Gravando áudio" })).getByRole("button", { name: /Parar e enviar/ }));

      const card = await screen.findByRole("region", { name: /Confirmação necessária/ });
      await user.click(within(card).getByRole("button", { name: "Aprovar e executar" }));
      expect(await screen.findByText("Apaguei.")).toBeInTheDocument();
      expect(screen.getAllByLabelText("Resposta em áudio")).toHaveLength(1);
    });
  });

  describe("painel Memória (R15)", () => {
    it("lista o aprendido, apaga um item e o vazio explica como o agente aprende", async () => {
      state.memories = [{ id: "m1", kind: "preference", content: "Prefere respostas em tópicos curtos", confidence: 0.9, updatedAt: "2026-12-17T10:00:00Z" }];
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: /Olá/ });
      await user.click(screen.getByRole("button", { name: /Memória/ }));

      const panel = await screen.findByRole("complementary", { name: "Memória" });
      expect(await within(panel).findByText("Prefere respostas em tópicos curtos")).toBeInTheDocument();
      expect(within(panel).getByText("Preferência")).toBeInTheDocument();

      await user.click(within(panel).getByRole("button", { name: /Apagar: Prefere respostas/ }));
      expect(await within(panel).findByText(/Ainda não aprendi nada/)).toBeInTheDocument();
      expect(state.calls.some((call) => call.method === "DELETE" && call.path === "/personal-ai/memories/m1")).toBe(true);
    });

    it("\"Esquecer tudo\" só age após confirmação", async () => {
      state.memories = [{ id: "m1", kind: "fact", content: "Mora em Curitiba", confidence: 0.8, updatedAt: "2026-12-17T10:00:00Z" }];
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: /Olá/ });
      await user.click(screen.getByRole("button", { name: /Memória/ }));
      await user.click(await screen.findByRole("button", { name: "Esquecer tudo" }));

      expect(confirm).toHaveBeenCalled();
      expect(state.calls.some((call) => call.method === "DELETE" && call.path === "/personal-ai/memories")).toBe(false);
    });
  });

});
