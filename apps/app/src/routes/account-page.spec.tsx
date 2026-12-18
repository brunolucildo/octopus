import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/app";
import { Toaster } from "@/components/ui/sonner";
import type { ApiKeyView, CreatedApiKey } from "@/features/api-keys/types";

type Call = { method: string; path: string; body: unknown };

const activeKey: ApiKeyView = {
  id: "00000000-0000-4000-8000-0000000000a1",
  name: "Claude local",
  prefix: "octo_ab12cd...",
  createdAt: "2026-12-10T10:00:00.000Z",
  revokedAt: null,
  lastUsedAt: null,
};

const revokedKey: ApiKeyView = {
  id: "00000000-0000-4000-8000-0000000000a2",
  name: "Antigo",
  prefix: "octo_zz99xx...",
  createdAt: "2026-12-01T10:00:00.000Z",
  revokedAt: "2026-12-15T10:00:00.000Z",
  lastUsedAt: "2026-12-14T10:00:00.000Z",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Options = {
  failList?: number | "network";
  failCreate?: { status: number; message: string };
  failRevoke?: { status: number; message: string };
};

function installFakeApi(initial: ApiKeyView[], options: Options = {}) {
  const keys = [...initial];
  const calls: Call[] = [];
  let listFailure = options.failList;
  let issued = 0;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url).pathname;
    const method = init?.method ?? "GET";
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    calls.push({ method, path, body });

    if (path === "/auth/api-keys" && method === "GET") {
      if (listFailure === "network") throw new TypeError("Failed to fetch");
      if (listFailure !== undefined) {
        const status = listFailure;
        listFailure = undefined;
        return json({ message: "Falha ao listar chaves.", statusCode: status }, status);
      }
      return json(keys);
    }
    if (path === "/auth/api-keys" && method === "POST") {
      if (options.failCreate)
        return json({ message: options.failCreate.message }, options.failCreate.status);
      const inputBody = body as { name: string };
      issued += 1;
      const secret = `octo_abcdef123456${issued}`;
      const created: CreatedApiKey = {
        id: `00000000-0000-4000-8000-0000000000b${issued}`,
        name: inputBody.name,
        prefix: "octo_abcdef...",
        createdAt: "2026-12-17T12:00:00.000Z",
        revokedAt: null,
        lastUsedAt: null,
        secret,
      };
      const { secret: _secret, ...view } = created;
      keys.unshift(view);
      return json(created, 201);
    }
    const revokeMatch = /^\/auth\/api-keys\/([^/]+)$/.exec(path);
    if (revokeMatch !== null && method === "DELETE") {
      if (options.failRevoke)
        return json({ message: options.failRevoke.message }, options.failRevoke.status);
      const key = keys.find((candidate) => candidate.id === revokeMatch[1]);
      if (!key) return json({ message: "Chave não encontrada." }, 404);
      keys[keys.indexOf(key)] = { ...key, revokedAt: "2026-12-17T13:00:00.000Z" };
      return new Response(null, { status: 204 });
    }
    if (path === "/agents" || path === "/tools" || path === "/rag/sources") return json([]);
    return json({ message: "não mapeado", statusCode: 404 }, 404);
  });

  vi.stubGlobal("fetch", fetchMock);
  return { calls, keys };
}

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App />
      <Toaster />
    </QueryClientProvider>,
  );
}

function openAccount() {
  window.history.replaceState(null, "", "/conta");
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("rota /conta", () => {
  it("o menu inclui Conta, marca aria-current e troca de tela sem recarregar", async () => {
    installFakeApi([]);
    const user = userEvent.setup();
    renderApp();

    const nav = screen.getByRole("navigation", { name: "Principal" });
    expect(within(nav).getByRole("link", { name: "Conta" })).toHaveAttribute("href", "/conta");
    await user.click(within(nav).getByRole("link", { name: "Conta" }));

    expect(window.location.pathname).toBe("/conta");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Minha conta" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Chaves de API" })).toBeInTheDocument();
    expect(document.title).toBe("Minha conta · Octopus");
    expect(
      within(screen.getByRole("navigation", { name: "Principal" })).getByRole("link", {
        name: "Conta",
      }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("abre direto em /conta e mostra o estado vazio", async () => {
    installFakeApi([]);
    openAccount();
    renderApp();
    expect(await screen.findByText(/Nenhuma chave de API ainda/)).toBeInTheDocument();
  });

  it("lista nome, prefixo, estado e último uso sem expor segredo", async () => {
    installFakeApi([activeKey, revokedKey]);
    openAccount();
    renderApp();

    expect(await screen.findByText("Claude local")).toBeInTheDocument();
    expect(screen.getByText("Antigo")).toBeInTheDocument();
    expect(screen.getByText("Ativa")).toBeInTheDocument();
    expect(screen.getByText("Revogada")).toBeInTheDocument();
    expect(screen.getByText("octo_ab12cd...")).toBeInTheDocument();
    expect(screen.getByText(/Último uso: —/)).toBeInTheDocument();
    expect(screen.queryByText("octo_abcdef1234561")).not.toBeInTheDocument();
  });

  it("erro na lista mostra a mensagem e 'Tentar novamente' recarrega", async () => {
    installFakeApi([activeKey], { failList: 503 });
    openAccount();
    const user = userEvent.setup();
    renderApp();

    expect(
      await screen.findByText("Não foi possível carregar as chaves de API"),
    ).toBeInTheDocument();
    expect(screen.getByText("Falha ao listar chaves.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText("Claude local")).toBeInTheDocument();
  });

  it("falha de rede na lista mostra erro sem quebrar a página", async () => {
    installFakeApi([], { failList: "network" });
    openAccount();
    renderApp();
    expect(
      await screen.findByText("Não foi possível carregar as chaves de API"),
    ).toBeInTheDocument();
  });
});

describe("criar chave de API", () => {
  it("cria, mostra o segredo uma vez, copia e não o reaparece na lista", async () => {
    const api = installFakeApi([]);
    openAccount();
    const user = userEvent.setup();
    renderApp();
    await screen.findByText(/Nenhuma chave de API ainda/);

    await user.type(screen.getByLabelText("Nome da chave"), "Claude local");
    await user.click(screen.getByRole("button", { name: "Criar chave de API" }));

    expect(await screen.findByText("octo_abcdef1234561")).toBeInTheDocument();
    expect(screen.getByText(/não será mostrado novamente/)).toBeInTheDocument();
    expect(api.calls.find((call) => call.method === "POST")?.body).toEqual({ name: "Claude local" });

    await user.click(screen.getByRole("button", { name: "Copiar segredo" }));
    expect(await navigator.clipboard.readText()).toBe("octo_abcdef1234561");
    expect(await screen.findByText("Copiado!")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Guardei o segredo" }));
    expect(screen.queryByText("octo_abcdef1234561")).not.toBeInTheDocument();
    expect(await screen.findByText("Claude local")).toBeInTheDocument();
    expect(screen.getByText("octo_abcdef...")).toBeInTheDocument();
  });

  it("o segredo não reaparece ao navegar para outra tela e voltar", async () => {
    installFakeApi([]);
    openAccount();
    const user = userEvent.setup();
    renderApp();
    await screen.findByText(/Nenhuma chave de API ainda/);

    await user.type(screen.getByLabelText("Nome da chave"), "Claude local");
    await user.click(screen.getByRole("button", { name: "Criar chave de API" }));
    expect(await screen.findByText("octo_abcdef1234561")).toBeInTheDocument();

    const nav = screen.getByRole("navigation", { name: "Principal" });
    await user.click(within(nav).getByRole("link", { name: "RAG" }));
    await user.click(
      within(screen.getByRole("navigation", { name: "Principal" })).getByRole("link", {
        name: "Conta",
      }),
    );

    expect(await screen.findByText("Claude local")).toBeInTheDocument();
    expect(screen.queryByText("octo_abcdef1234561")).not.toBeInTheDocument();
  });

  it("nome vazio é recusado no cliente sem chamar a API", async () => {
    const api = installFakeApi([]);
    openAccount();
    const user = userEvent.setup();
    renderApp();
    await screen.findByText(/Nenhuma chave de API ainda/);

    await user.click(screen.getByRole("button", { name: "Criar chave de API" }));
    expect(screen.getByText("Informe um nome para a chave.")).toHaveAttribute("role", "alert");
    expect(screen.getByLabelText("Nome da chave")).toHaveAttribute("aria-invalid", "true");
    expect(api.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("erro 409 da API é exibido em texto", async () => {
    installFakeApi([], {
      failCreate: {
        status: 409,
        message: "Limite de 10 chaves de API ativas atingido. Revogue uma chave antes de criar outra.",
      },
    });
    openAccount();
    const user = userEvent.setup();
    renderApp();
    await screen.findByText(/Nenhuma chave de API ainda/);

    await user.type(screen.getByLabelText("Nome da chave"), "Excedente");
    await user.click(screen.getByRole("button", { name: "Criar chave de API" }));

    expect(await screen.findByText(/Limite de 10 chaves de API ativas/)).toHaveAttribute(
      "role",
      "alert",
    );
  });

  it("com 10 chaves ativas desabilita a criação e orienta a revogar", async () => {
    const many: ApiKeyView[] = Array.from({ length: 10 }, (_, index) => ({
      ...activeKey,
      id: `00000000-0000-4000-8000-0000000000c${index}`,
      name: `Chave ${index + 1}`,
    }));
    const api = installFakeApi(many);
    openAccount();
    renderApp();

    expect(await screen.findByText(/Limite de 10 chaves ativas atingido/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Criar chave de API" })).toBeDisabled();
    expect(api.calls.some((call) => call.method === "POST")).toBe(false);
  });
});

describe("revogar chave de API", () => {
  it("pede confirmação com nome/prefixo; cancelar não chama a API e confirmar revoga", async () => {
    const api = installFakeApi([activeKey, revokedKey]);
    openAccount();
    const user = userEvent.setup();
    renderApp();
    await screen.findByText("Claude local");

    await user.click(screen.getByRole("button", { name: "Revogar chave Claude local" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/Claude local/)).toBeInTheDocument();
    expect(within(dialog).getByText(/octo_ab12cd\.\.\./)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(api.calls.some((call) => call.method === "DELETE")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Revogar chave Claude local" }));
    await user.click(await screen.findByRole("button", { name: "Revogar chave" }));

    await waitFor(() => expect(api.calls.some((call) => call.method === "DELETE")).toBe(true));
    expect(await screen.findAllByText("Revogada")).toHaveLength(2);
    expect(
      screen.queryByRole("button", { name: "Revogar chave Claude local" }),
    ).not.toBeInTheDocument();
  });

  it("mantém o diálogo aberto e mostra o erro se a revogação falhar", async () => {
    installFakeApi([activeKey], {
      failRevoke: { status: 503, message: "Não foi possível revogar agora." },
    });
    openAccount();
    const user = userEvent.setup();
    renderApp();
    await screen.findByText("Claude local");

    await user.click(screen.getByRole("button", { name: "Revogar chave Claude local" }));
    await user.click(await screen.findByRole("button", { name: "Revogar chave" }));

    expect(await screen.findByText("Não foi possível revogar agora.")).toHaveAttribute(
      "role",
      "alert",
    );
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });
});
