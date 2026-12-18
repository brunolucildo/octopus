import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

const input = () => screen.getByRole("combobox", { name: "Mensagem" });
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
    const chatNav = screen.getByRole("navigation", { name: "Principal" });
    expect(within(chatNav).getByRole("link", { name: "Chat" })).toHaveAttribute("aria-current", "page");
    expect(input()).toBeInTheDocument();
  });

  it("o cabeçalho do chat leva a /agents sem recarregar e o foco vai para o conteúdo", async () => {
    installFakeApi();
    const user = userEvent.setup();
    openChat();

    const nav = screen.getByRole("navigation", { name: "Principal" });
    await user.click(within(nav).getByRole("link", { name: "Agentes" }));

    expect(window.location.pathname).toBe("/agents");
    await waitFor(() => expect(document.activeElement?.id).toBe("conteudo"));
  });
});

describe("cabeçalho padrão (spec 0020, R16)", () => {
  it("é igual em todas as páginas: mesmos links e botões, na mesma ordem", () => {
    installFakeApi();
    const controls = (path: string) => {
      window.history.replaceState(null, "", path);
      const { unmount } = renderApp();
      const banner = screen.getByRole("banner");
      const names = [
        ...within(banner).getAllByRole("link"),
        ...within(banner).getAllByRole("button"),
      ].map((element) => element.textContent?.trim() || element.getAttribute("aria-label"));
      unmount();
      return names;
    };

    const agents = controls("/agents");
    expect(agents).toContain("Chat");
    for (const path of ["/chat", "/rag", "/conta", "/nao-existe"]) {
      expect(controls(path), path).toEqual(agents);
    }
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

describe("slash commands (spec 0021)", () => {
  const names = () => screen.queryAllByRole("option").map((option) => option.textContent);

  it("/ abre o popup com todos os comandos, o primeiro destacado e o foco no campo (R1, R10)", async () => {
    installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/");

    expect(screen.getByRole("listbox", { name: "Comandos" })).toBeInTheDocument();
    expect(names()).toEqual([
      "/agentesIr para a lista de agentes",
      "/ajudaMostrar os comandos disponíveis",
      "/limparLimpar a conversa na tela",
    ]);
    const [first] = screen.getAllByRole("option");
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(input()).toHaveFocus();
    expect(input()).toHaveAttribute("aria-expanded", "true");
    expect(input()).toHaveAttribute("aria-activedescendant", first?.id);
    expect(screen.getByText("3 comandos disponíveis")).toBeInTheDocument();
  });

  it("não abre com / fora do início ou com texto comum (R1)", async () => {
    installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "olá /");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input()).toHaveAttribute("aria-expanded", "false");
  });

  it("filtra por prefixo sem caixa nem acento e volta a listar tudo ao apagar (R2)", async () => {
    installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/LÍ");
    expect(names()).toEqual(["/limparLimpar a conversa na tela"]);

    await user.clear(input());
    await user.type(input(), "/a");
    expect(names()).toHaveLength(2);
    await user.type(input(), "{Backspace}");
    expect(names()).toHaveLength(3);
  });

  it("↑/↓ movem o destaque com volta ao início e ao fim, sem enviar (R3)", async () => {
    const { chatCalls } = installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/");
    const selected = () => screen.getAllByRole("option").findIndex((o) => o.getAttribute("aria-selected") === "true");
    await user.keyboard("{ArrowDown}");
    expect(selected()).toBe(1);
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(selected()).toBe(0);
    await user.keyboard("{ArrowUp}");
    expect(selected()).toBe(2);
    expect(chatCalls).toHaveLength(0);
  });

  it("Enter completa o comando destacado sem enviar; o segundo Enter executa (R4, R7)", async () => {
    const { chatCalls } = installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/li{Enter}");

    expect(input()).toHaveValue("/limpar ");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input()).toHaveFocus();
    expect(chatCalls).toHaveLength(0);

    await user.keyboard("{Enter}");
    expect(input()).toHaveValue("");
    expect(chatCalls).toHaveLength(0);
  });

  it("completa um comando já digitado por inteiro em vez de executar (R4)", async () => {
    installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/ajuda{Enter}");

    expect(input()).toHaveValue("/ajuda ");
    expect(screen.queryByText("Comandos disponíveis:")).toBeNull();
  });

  it("Tab completa com o popup aberto e não captura o foco com ele fechado (R4)", async () => {
    installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/ag{Tab}");
    expect(input()).toHaveValue("/agentes ");
    expect(input()).toHaveFocus();

    await user.keyboard("{Tab}");
    expect(input()).not.toHaveFocus();
  });

  it("clicar num item completa o comando e devolve o foco ao campo (R5)", async () => {
    installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/");
    await user.click(screen.getByRole("option", { name: /\/ajuda/ }));

    expect(input()).toHaveValue("/ajuda ");
    expect(input()).toHaveFocus();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("Esc fecha o popup mantendo o texto; digitar de novo reabre (R6)", async () => {
    installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/li{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input()).toHaveValue("/li");
    expect(input()).toHaveFocus();

    await user.type(input(), "m");
    expect(names()).toEqual(["/limparLimpar a conversa na tela"]);
  });

  it("sem correspondência mostra o aviso e o Enter envia como mensagem comum (R8, R9)", async () => {
    const stream = controllableStream();
    const { chatCalls } = installFakeApi([stream.response]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/xyz");
    expect(screen.getByText("Nenhum comando encontrado.", { selector: "p:not(.sr-only)" })).toBeInTheDocument();
    expect(input()).not.toHaveAttribute("aria-controls");

    await user.keyboard("{Enter}");
    expect(chatCalls).toEqual([{ body: { message: "/xyz" } }]);
    act(() => stream.close());
  });

  it("comando com argumento vai ao chat como mensagem comum (R8)", async () => {
    const stream = controllableStream();
    const { chatCalls } = installFakeApi([stream.response]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/limpar algo{Enter}");

    expect(chatCalls).toEqual([{ body: { message: "/limpar algo" } }]);
    act(() => stream.close());
  });

  it("/ajuda mostra os comandos como mensagem local, sem chamar a API (R7)", async () => {
    const { chatCalls } = installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/ajuda ");
    await user.keyboard("{Enter}");

    const log = screen.getByRole("log", { name: "Conversa" });
    expect(within(log).getByText(/Comandos disponíveis:/)).toHaveTextContent("/limpar — Limpar a conversa na tela");
    expect(within(log).getByText("Octopus")).toBeInTheDocument();
    expect(input()).toHaveValue("");
    expect(chatCalls).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("/agentes navega para /agents sem recarregar (R7)", async () => {
    const { chatCalls } = installFakeApi();
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "/agentes ");
    await user.keyboard("{Enter}");

    expect(window.location.pathname).toBe("/agents");
    expect(chatCalls).toHaveLength(0);
  });

  it("/limpar esvazia a conversa e, com resposta em andamento, libera novo envio (R7, R11)", async () => {
    const first = controllableStream();
    const second = controllableStream();
    const { chatCalls } = installFakeApi([first.response, second.response]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "primeira{Enter}");
    act(() => first.emit("route", { agentId: "a1", agentName: "Clima" }));
    expect(await screen.findByText("primeira")).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();

    await user.type(input(), "/limpar ");
    expect(sendButton()).toBeEnabled();
    await user.keyboard("{Enter}");

    expect(screen.queryByText("primeira")).toBeNull();
    expect(screen.getByText("Pergunte qualquer coisa aos seus agentes.")).toBeInTheDocument();
    expect(chatCalls).toHaveLength(1);

    await user.type(input(), "segunda{Enter}");
    expect(chatCalls).toHaveLength(2);
    expect(await screen.findByText("segunda")).toBeInTheDocument();
    act(() => second.close());
  });

  it("texto comum segue bloqueado durante a resposta, mas /ajuda funciona sem alterá-la (R11)", async () => {
    const stream = controllableStream();
    installFakeApi([stream.response]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "oi{Enter}");
    act(() => stream.emit("route", { agentId: "a1", agentName: "Clima" }));
    act(() => stream.emit("delta", { text: "Parcial" }));
    expect(await screen.findByText("Parcial")).toBeInTheDocument();

    await user.type(input(), "outra");
    expect(sendButton()).toBeDisabled();
    await user.clear(input());

    await user.type(input(), "/ajuda ");
    await user.keyboard("{Enter}");
    const log = screen.getByRole("log", { name: "Conversa" });
    expect(within(log).getByText(/Comandos disponíveis:/)).toBeInTheDocument();
    expect(within(log).getByText("Parcial")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Respondendo…");
    act(() => stream.close());
  });

  it("não intercepta Enter nem setas durante a composição IME (R12)", async () => {
    const { chatCalls } = installFakeApi();
    openChat();
    const field = input();
    field.focus();
    fireEvent.change(field, { target: { value: "/" } });

    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    fireEvent.keyDown(field, { key: "ArrowDown", isComposing: true });

    expect(field).toHaveValue("/");
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    expect(chatCalls).toHaveLength(0);
  });

  it("sem popup, Enter envia e Shift+Enter quebra linha como antes", async () => {
    const stream = controllableStream();
    const { chatCalls } = installFakeApi([stream.response]);
    const user = userEvent.setup();
    openChat();

    await user.type(input(), "a{Shift>}{Enter}{/Shift}b");
    expect(input()).toHaveValue("a\nb");
    await user.keyboard("{Enter}");
    expect(chatCalls).toEqual([{ body: { message: "a\nb" } }]);
    act(() => stream.close());
  });
});
