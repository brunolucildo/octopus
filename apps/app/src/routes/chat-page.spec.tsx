import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/app";

type ChatCall = { body: unknown };

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/** Stream SSE controlado pelo teste: cada `emit` entrega um evento; `close` encerra. */
function controllableStream() {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      controller = ctrl;
    },
  });
  return {
    response: () =>
      new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    emit: (event: string, data: unknown) =>
      controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)),
    close: () => controller.close(),
  };
}

type ChatReply = () => Response | Promise<Response>;

function installFakeApi(chatReplies: ChatReply[] = []) {
  const chatCalls: ChatCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url).pathname;
    if (path === "/chat" && init?.method === "POST") {
      chatCalls.push({ body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
      const reply = chatReplies.shift();
      if (reply === undefined) throw new Error("resposta de /chat não programada");
      return reply();
    }
    if (path === "/agents" || path === "/tools" || path === "/rag/sources") return json([]);
    if (path === "/auth/api-keys") return json([]);
    return json({ message: "não mapeado" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { chatCalls };
}

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

function openChat() {
  window.history.replaceState(null, "", "/chat");
  renderApp();
}

const input = () => screen.getByRole("textbox", { name: "Mensagem" });
const sendButton = () => screen.getByRole("button", { name: "Enviar" });

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("rotas /agents e /chat (R1–R3)", () => {
  it("/ redireciona para /agents com replaceState, preservando a query", () => {
    installFakeApi();
    window.history.replaceState(null, "", "/?agentId=abc");
    const before = window.history.length;

    renderApp();

    expect(window.location.pathname).toBe("/agents");
    expect(window.location.search).toBe("?agentId=abc");
    expect(window.history.length).toBe(before);
    expect(document.title).toBe("Agentes · Octopus");
  });

  it("o cabeçalho aponta Agentes para /agents (atual) e leva ao Chat sem recarregar", async () => {
    installFakeApi();
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/agents");
    renderApp();

    const nav = screen.getByRole("navigation", { name: "Principal" });
    expect(within(nav).getByRole("link", { name: "Agentes" })).toHaveAttribute("href", "/agents");
    expect(within(nav).getByRole("link", { name: "Agentes" })).toHaveAttribute("aria-current", "page");
    await user.click(within(nav).getByRole("link", { name: "Chat" }));

    expect(window.location.pathname).toBe("/chat");
    expect(document.title).toBe("Chat · Octopus");
    expect(screen.queryByRole("navigation", { name: "Principal" })).not.toBeInTheDocument();
    expect(input()).toBeInTheDocument();
  });

  it("“Voltar” leva a /agents sem recarregar e o foco vai para o conteúdo", async () => {
    installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.click(screen.getByRole("link", { name: "Voltar" }));

    expect(window.location.pathname).toBe("/agents");
    await waitFor(() => expect(document.activeElement?.id).toBe("conteudo"));
  });
});

describe("página /chat (R14–R19)", () => {
  it("mostra o estado vazio orientando a escrever", () => {
    installFakeApi();
    openChat();

    expect(screen.getByText("Pergunte qualquer coisa aos seus agentes.")).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
  });

  it("envia, mostra os estados e a resposta em trechos com o nome do agente", async () => {
    const stream = controllableStream();
    const { chatCalls } = installFakeApi([stream.response]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "Vai chover?");
    await user.click(sendButton());

    expect(chatCalls).toEqual([{ body: { message: "Vai chover?" } }]);
    expect(await screen.findByText("Vai chover?")).toBeInTheDocument();
    await waitFor(() => expect(input()).toHaveValue(""));
    expect(screen.getByRole("status")).toHaveTextContent("Escolhendo agente…");
    expect(sendButton()).toBeDisabled();

    act(() => stream.emit("route", { agentId: "a1", agentName: "Clima" }));
    expect(await screen.findByText("Clima")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Respondendo…"));

    act(() => stream.emit("delta", { text: "Sim, " }));
    expect(await screen.findByText("Sim,")).toBeInTheDocument();
    act(() => stream.emit("delta", { text: "à tarde." }));
    act(() => stream.emit("done", { runId: "r1", status: "completed", output: "Sim, à tarde." }));
    act(() => stream.close());

    expect(await screen.findByText("Sim, à tarde.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Resposta de Clima concluída."));
    await user.type(input(), "x");
    expect(sendButton()).toBeEnabled();
  });

  it("cada envio manda só a mensagem atual", async () => {
    const done = (text: string) => () => {
      const stream = controllableStream();
      stream.emit("route", { agentId: "a1", agentName: "Geral" });
      stream.emit("done", { runId: "r", status: "completed", output: text });
      stream.close();
      return stream.response();
    };
    const { chatCalls } = installFakeApi([done("um"), done("dois")]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "primeira{Enter}");
    await screen.findByText("um");
    await user.type(input(), "segunda{Enter}");
    await screen.findByText("dois");

    expect(chatCalls.map((call) => call.body)).toEqual([{ message: "primeira" }, { message: "segunda" }]);
  });

  it("Enter envia e Shift+Enter quebra a linha; durante o stream não há envio duplo", async () => {
    const stream = controllableStream();
    const { chatCalls } = installFakeApi([stream.response]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "linha 1{Shift>}{Enter}{/Shift}linha 2");
    expect(input()).toHaveValue("linha 1\nlinha 2");
    expect(chatCalls).toHaveLength(0);

    await user.keyboard("{Enter}");
    await waitFor(() => expect(chatCalls).toHaveLength(1));
    await user.type(input(), "outra{Enter}");

    expect(chatCalls).toHaveLength(1);
    expect(sendButton()).toBeDisabled();
  });

  it("recusa antes do stream: mensagem junto ao form com a espera do 429 e o texto mantido", async () => {
    installFakeApi([
      () => json({ message: "Muitos runs em pouco tempo." }, 429, { "Retry-After": "12" }),
    ]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "minha pergunta");
    await user.click(sendButton());

    expect(await screen.findByText("Muitos runs em pouco tempo. Tente novamente em 12 s.")).toBeInTheDocument();
    expect(input()).toHaveValue("minha pergunta");
    expect(input()).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText("Você")).not.toBeInTheDocument();
    expect(sendButton()).toBeEnabled();
  });

  it.each([
    [409, "Nenhum agente disponível para o chat."],
    [502, "Não foi possível escolher um agente agora."],
  ])("recusa %s mostra a mensagem da API", async (status, message) => {
    installFakeApi([() => json({ message }, status)]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "oi{Enter}");

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("erro no stream marca a resposta como falha e permite reenviar", async () => {
    const failing = () => {
      const stream = controllableStream();
      stream.emit("route", { agentId: "a1", agentName: "Clima" });
      stream.emit("error", { message: "Saída bloqueada por política de segurança (pii).", rule: "pii" });
      stream.close();
      return stream.response();
    };
    const { chatCalls } = installFakeApi([failing, failing]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "qual o CPF?{Enter}");

    const log = screen.getByRole("log", { name: "Conversa" });
    expect(await within(log).findByText(/Saída bloqueada por política de segurança/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Erro: Saída bloqueada");
    await user.type(input(), "de novo{Enter}");
    await waitFor(() => expect(chatCalls).toHaveLength(2));
  });

  it("conexão cortada antes do desfecho mantém o texto parcial e avisa a falha", async () => {
    const cut = () => {
      const stream = controllableStream();
      stream.emit("route", { agentId: "a1", agentName: "Clima" });
      stream.emit("delta", { text: "Parcial" });
      stream.close();
      return stream.response();
    };
    installFakeApi([cut]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "oi{Enter}");

    expect(await screen.findByText("Parcial")).toBeInTheDocument();
    const log = screen.getByRole("log", { name: "Conversa" });
    expect(await within(log).findByText(/A conexão foi interrompida/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Erro: A conexão foi interrompida");
  });

  it("renderiza a resposta com o Markdown seguro (sem HTML cru)", async () => {
    const reply = () => {
      const stream = controllableStream();
      stream.emit("route", { agentId: "a1", agentName: "Geral" });
      stream.emit("delta", { text: "**negrito** <b>cru</b>" });
      stream.emit("done", { runId: "r", status: "completed", output: "**negrito** <b>cru</b>" });
      stream.close();
      return stream.response();
    };
    installFakeApi([reply]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "oi{Enter}");

    expect(await screen.findByText("negrito")).toContainHTML("<strong>negrito</strong>");
    expect(document.querySelector("b")).toBeNull();
  });
});
