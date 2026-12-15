import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/api-client";
import { AppHeader } from "@/components/app-header";
import { AuthGate } from "./auth-gate";

const USER = { id: "u1", email: "ana@example.com", name: "Ana" };

type Handler = (init: RequestInit) => Response | Promise<Response>;

/** O app envia o corpo como texto JSON; aqui ele volta a objeto para comparar. */
function bodyOf(init: RequestInit | undefined): unknown {
  return typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/** `fetch` falso que imita a API de autenticação; `routes` é consultado por "MÉTODO /caminho". */
function stubApi(routes: Record<string, Handler>) {
  const calls: Array<{ key: string; init: RequestInit }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const key = `${init.method} ${new URL(url).pathname}`;
      calls.push({ key, init });
      const handler = routes[key];
      if (!handler) return json({ message: `sem rota ${key}` }, 404);
      return handler(init);
    }),
  );
  return calls;
}

function renderGate(children = <p>Conteúdo protegido</p>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthGate>{children}</AuthGate>
    </QueryClientProvider>,
  );
  return queryClient;
}

beforeEach(() => {
  document.title = "";
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AuthGate", () => {
  it("sem sessão mostra o login e nunca o conteúdo protegido", async () => {
    stubApi({ "GET /auth/me": () => json({ message: "Autenticação necessária." }, 401) });

    renderGate();

    expect(screen.getByLabelText("Verificando sessão")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeInTheDocument();
    expect(screen.queryByText("Conteúdo protegido")).not.toBeInTheDocument();
    expect(document.title).toBe("Entrar · Multi-Agents");
  });

  it("com sessão válida mostra o conteúdo e envia o cookie (credentials include)", async () => {
    const calls = stubApi({ "GET /auth/me": () => json(USER) });

    renderGate();

    expect(await screen.findByText("Conteúdo protegido")).toBeInTheDocument();
    expect(calls[0]?.init.credentials).toBe("include");
  });

  it("falha de rede ao verificar a sessão mostra o erro e permite tentar novamente", async () => {
    let attempts = 0;
    stubApi({
      "GET /auth/me": () => {
        attempts += 1;
        return attempts === 1 ? json({ message: "x" }, 500) : json(USER);
      },
    });
    const user = userEvent.setup();

    renderGate();

    expect(await screen.findByRole("alert")).toHaveTextContent("A API encontrou um erro interno");
    await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText("Conteúdo protegido")).toBeInTheDocument();
  });

  it("entra com e-mail e senha e passa a mostrar o conteúdo", async () => {
    const calls = stubApi({
      "GET /auth/me": () => json({ message: "x" }, 401),
      "POST /auth/login": () => json(USER),
    });
    const user = userEvent.setup();
    renderGate();

    await user.type(await screen.findByLabelText("E-mail"), "ana@example.com");
    await user.type(screen.getByLabelText("Senha"), "senha-de-teste-123");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    expect(await screen.findByText("Conteúdo protegido")).toBeInTheDocument();
    const login = calls.find((call) => call.key === "POST /auth/login");
    expect(bodyOf(login?.init)).toEqual({
      email: "ana@example.com",
      password: "senha-de-teste-123",
    });
  });

  it("credencial inválida mostra a mensagem da API e mantém o que foi digitado", async () => {
    stubApi({
      "GET /auth/me": () => json({ message: "x" }, 401),
      "POST /auth/login": () => json({ message: "E-mail ou senha inválidos." }, 401),
    });
    const user = userEvent.setup();
    renderGate();

    await user.type(await screen.findByLabelText("E-mail"), "ana@example.com");
    await user.type(screen.getByLabelText("Senha"), "errada-123456");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("E-mail ou senha inválidos.");
    expect(screen.getByLabelText("E-mail")).toHaveValue("ana@example.com");
    expect(screen.queryByText("Conteúdo protegido")).not.toBeInTheDocument();
  });

  it("429 mostra o tempo de espera pedido pela API", async () => {
    stubApi({
      "GET /auth/me": () => json({ message: "x" }, 401),
      "POST /auth/login": () => json({ message: "Muitas tentativas." }, 429, { "Retry-After": "600" }),
    });
    const user = userEvent.setup();
    renderGate();

    await user.type(await screen.findByLabelText("E-mail"), "ana@example.com");
    await user.type(screen.getByLabelText("Senha"), "errada-123456");
    await user.click(screen.getByRole("button", { name: "Entrar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Tente novamente em 10 min.");
  });

  it("cria a conta e entra em seguida; cadastro não autorizado mostra a mensagem da API", async () => {
    const calls = stubApi({
      "GET /auth/me": () => json({ message: "x" }, 401),
      "POST /auth/register": (init) =>
        (bodyOf(init) as { email: string }).email === "fora@outro.com"
          ? json({ message: "Cadastro não autorizado." }, 403)
          : json(USER, 201),
      "POST /auth/login": () => json(USER),
    });
    const user = userEvent.setup();
    renderGate();

    await user.click(await screen.findByRole("button", { name: "Não tenho conta. Criar conta" }));
    expect(screen.getByRole("heading", { name: "Criar conta" })).toBeInTheDocument();

    await user.type(screen.getByLabelText("E-mail"), "fora@outro.com");
    await user.type(screen.getByLabelText("Senha"), "senha-de-teste-123");
    await user.click(screen.getByRole("button", { name: "Criar conta" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cadastro não autorizado.");
    expect(calls.some((call) => call.key === "POST /auth/login")).toBe(false);

    await user.clear(screen.getByLabelText("E-mail"));
    await user.type(screen.getByLabelText("E-mail"), "ana@example.com");
    await user.click(screen.getByRole("button", { name: "Criar conta" }));
    expect(await screen.findByText("Conteúdo protegido")).toBeInTheDocument();
  });

  it("permite mostrar e ocultar a senha digitada", async () => {
    stubApi({ "GET /auth/me": () => json({ message: "x" }, 401) });
    const user = userEvent.setup();
    renderGate();

    const password = await screen.findByLabelText("Senha");
    expect(password).toHaveAttribute("type", "password");

    await user.type(password, "senha-de-teste-123");
    await user.click(screen.getByRole("button", { name: "Mostrar senha" }));
    expect(screen.getByLabelText("Senha")).toHaveAttribute("type", "text");
    expect(screen.getByLabelText("Senha")).toHaveValue("senha-de-teste-123");

    await user.click(screen.getByRole("button", { name: "Ocultar senha" }));
    expect(screen.getByLabelText("Senha")).toHaveAttribute("type", "password");
  });

  it("valida a senha mínima do cadastro antes de chamar a API", async () => {
    const calls = stubApi({ "GET /auth/me": () => json({ message: "x" }, 401) });
    const user = userEvent.setup();
    renderGate();

    await user.click(await screen.findByRole("button", { name: "Não tenho conta. Criar conta" }));
    await user.type(screen.getByLabelText("E-mail"), "ana@example.com");
    await user.type(screen.getByLabelText("Senha"), "curta");
    await user.click(screen.getByRole("button", { name: "Criar conta" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("no mínimo 10 caracteres");
    expect(calls.some((call) => call.key === "POST /auth/register")).toBe(false);
  });

  it("401 em qualquer chamada volta ao login com o aviso e descarta os dados em cache", async () => {
    stubApi({
      "GET /auth/me": () => json(USER),
      "GET /agents": () => json({ message: "Autenticação necessária." }, 401),
    });
    function Probe() {
      useQuery({ queryKey: ["agents"], queryFn: () => apiRequest("/agents") });
      return <p>Conteúdo protegido</p>;
    }
    const queryClient = renderGate(<Probe />);
    queryClient.setQueryData(["agents", "dado-do-usuario-anterior"], [1]);

    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeInTheDocument();
    expect(screen.getByText(/Sua sessão expirou/)).toBeInTheDocument();
    expect(queryClient.getQueryData(["agents", "dado-do-usuario-anterior"])).toBeUndefined();
    expect(queryClient.getQueryData(["session"])).toBeNull();
  });

  it("Sair revoga a sessão, descarta o cache e volta ao login", async () => {
    const calls = stubApi({
      "GET /auth/me": () => json(USER),
      "POST /auth/logout": () => new Response(null, { status: 204 }),
    });
    const user = userEvent.setup();
    const queryClient = renderGate(
      <>
        <AppHeader />
        <p>Conteúdo protegido</p>
      </>,
    );
    queryClient.setQueryData(["agents", "list"], [1]);

    const banner = await screen.findByRole("banner");
    await waitFor(() => expect(within(banner).getByRole("button", { name: "Sair" })).toBeInTheDocument());
    await user.click(within(banner).getByRole("button", { name: "Sair" }));

    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeInTheDocument();
    expect(calls.some((call) => call.key === "POST /auth/logout")).toBe(true);
    expect(queryClient.getQueryData(["agents", "list"])).toBeUndefined();
    expect(screen.queryByText(/Sua sessão expirou/)).not.toBeInTheDocument();
  });
});
