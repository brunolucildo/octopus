import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/app";
import { Toaster } from "@/components/ui/sonner";
import type { Source } from "@/features/rag/types";

type Call = { method: string; path: string; body: unknown };

const manual: Source = {
  id: "00000000-0000-4000-8000-000000000a01",
  name: "Manual do produto",
  type: "pdf",
  chunkCount: 12,
  characters: 5400,
  createdAt: "2026-12-10T10:00:00.000Z",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Options = {
  failList?: number | "network";
  /** Nome de arquivo -> status HTTP e mensagem de erro do upload. */
  failFiles?: Record<string, { status: number; message: string }>;
  failText?: { status: number; message: string };
  results?: unknown[];
};

function installFakeApi(initial: Source[], options: Options = {}) {
  const sources = [...initial];
  const calls: Call[] = [];
  let listFailure = options.failList;
  let uploading = 0;
  let maxParallel = 0;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url).pathname;
    const method = init?.method ?? "GET";
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    calls.push({ method, path, body });

    if (path === "/agents") return json([]);
    if (path === "/tools") return json([]);

    if (path === "/rag/sources" && method === "GET") {
      if (listFailure === "network") throw new TypeError("Failed to fetch");
      if (listFailure !== undefined) {
        const status = listFailure;
        listFailure = undefined;
        return json(
          { message: "Base vetorial indisponível. Suba o Docker.", statusCode: status },
          status,
        );
      }
      return json(sources);
    }
    if (path === "/rag/sources/text" && method === "POST") {
      if (options.failText)
        return json({ message: options.failText.message }, options.failText.status);
      const input = body as { name?: string; text: string };
      const created: Source = {
        id: `00000000-0000-4000-8000-000000000b${sources.length}`,
        name: input.name ?? "Texto colado em agora",
        type: "text",
        chunkCount: 1,
        characters: input.text.length,
        createdAt: "2026-12-14T12:00:00.000Z",
      };
      sources.unshift(created);
      return json(created, 201);
    }
    if (path === "/rag/sources/file" && method === "POST") {
      const file = (body as FormData).get("file") as File;
      uploading += 1;
      maxParallel = Math.max(maxParallel, uploading);
      await new Promise((resolve) => setTimeout(resolve, 5));
      uploading -= 1;
      const failure = options.failFiles?.[file.name];
      if (failure) return json({ message: failure.message }, failure.status);
      const created: Source = {
        id: `00000000-0000-4000-8000-000000000c${sources.length}`,
        name: file.name,
        type: file.name.split(".").pop() ?? "txt",
        chunkCount: 1,
        characters: 10,
        createdAt: "2026-12-14T12:00:00.000Z",
      };
      sources.unshift(created);
      return json(created, 201);
    }
    const deleteMatch = /^\/rag\/sources\/([^/]+)$/.exec(path);
    if (deleteMatch !== null && method === "DELETE") {
      const index = sources.findIndex((source) => source.id === deleteMatch[1]);
      if (index === -1) return json({ message: "Fonte não encontrada.", statusCode: 404 }, 404);
      sources.splice(index, 1);
      return new Response(null, { status: 204 });
    }
    if (path === "/rag/search" && method === "POST")
      return json({ results: options.results ?? [] });

    return json({ message: "não mapeado", statusCode: 404 }, 404);
  });

  vi.stubGlobal("fetch", fetchMock);
  return { calls, sources, maxParallel: () => maxParallel };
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

function openRag() {
  window.history.replaceState(null, "", "/rag");
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("navegação", () => {
  it("o menu tem Agentes e RAG, marca a página atual com aria-current e troca de tela sem recarregar", async () => {
    installFakeApi([manual]);
    const user = userEvent.setup();
    renderApp();

    const nav = screen.getByRole("navigation", { name: "Principal" });
    expect(within(nav).getByRole("link", { name: "Agentes" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).getByRole("link", { name: "RAG" })).not.toHaveAttribute("aria-current");

    await user.click(within(nav).getByRole("link", { name: "RAG" }));

    expect(window.location.pathname).toBe("/rag");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Base de conhecimento" }),
    ).toBeInTheDocument();
    const navAfter = screen.getByRole("navigation", { name: "Principal" });
    expect(within(navAfter).getByRole("link", { name: "RAG" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(navAfter).getByRole("link", { name: "Agentes" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(document.title).toBe("Base de conhecimento · Octopus");
  });

  it("abre direto em /rag e mostra 'página não encontrada' para caminhos desconhecidos", () => {
    installFakeApi([]);
    openRag();
    const first = renderApp();
    expect(
      screen.getByRole("heading", { level: 1, name: "Base de conhecimento" }),
    ).toBeInTheDocument();
    first.unmount();

    window.history.replaceState(null, "", "/nada");
    renderApp();
    expect(
      screen.getByRole("heading", { level: 1, name: "Página não encontrada" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir para Agentes" })).toHaveAttribute("href", "/agents");
  });
});

describe("página /rag", () => {
  it("avisa que os dados ficam em memória e lista as fontes", async () => {
    installFakeApi([manual]);
    openRag();
    renderApp();

    expect(screen.getByText("Os dados ficam só em memória")).toBeInTheDocument();
    expect(await screen.findByText("Manual do produto")).toBeInTheDocument();
    expect(screen.getByText("PDF")).toBeInTheDocument();
    expect(await screen.findByText("1 fonte")).toBeInTheDocument();
  });

  it("estado vazio explica o próximo passo", async () => {
    installFakeApi([]);
    openRag();
    renderApp();
    expect(await screen.findByText("Nenhuma fonte ainda")).toBeInTheDocument();
  });

  it("erro 503 mostra a mensagem da API, a dica do Docker e 'Tentar novamente' recarrega", async () => {
    installFakeApi([manual], { failList: 503 });
    openRag();
    const user = userEvent.setup();
    renderApp();

    const alert = await screen.findByText("Não foi possível carregar as fontes");
    expect(alert).toBeInTheDocument();
    expect(screen.getByText(/Base vetorial indisponível/)).toBeInTheDocument();
    expect(screen.getByText("docker compose up -d")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText("Manual do produto")).toBeInTheDocument();
  });

  it("falha de rede na lista mostra erro sem a dica do Docker", async () => {
    installFakeApi([], { failList: "network" });
    openRag();
    renderApp();
    expect(await screen.findByText("Não foi possível carregar as fontes")).toBeInTheDocument();
    expect(screen.queryByText("docker compose up -d")).not.toBeInTheDocument();
  });

  describe("colar texto", () => {
    it("envia texto e nome opcional, limpa o campo e atualiza a lista", async () => {
      const api = installFakeApi([]);
      openRag();
      const user = userEvent.setup();
      renderApp();
      await screen.findByText("Nenhuma fonte ainda");

      await user.type(screen.getByLabelText("Nome (opcional)"), "Política");
      await user.type(screen.getByLabelText("Texto"), "A garantia é de um ano.");
      expect(screen.getByText(/23 \/ 200\.000 caracteres/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Ingerir texto" }));

      expect(await screen.findByText(/ingerida em 1 trecho/)).toBeInTheDocument();
      const post = api.calls.find((call) => call.path === "/rag/sources/text");
      expect(post?.body).toEqual({ name: "Política", text: "A garantia é de um ano." });
      expect(screen.getByLabelText("Texto")).toHaveValue("");
      expect(await screen.findByText("1 fonte")).toBeInTheDocument();
    });

    it("sem nome, não envia o campo name", async () => {
      const api = installFakeApi([]);
      openRag();
      const user = userEvent.setup();
      renderApp();
      await user.type(screen.getByLabelText("Texto"), "algo");
      await user.click(screen.getByRole("button", { name: "Ingerir texto" }));
      await waitFor(() =>
        expect(api.calls.some((call) => call.path === "/rag/sources/text")).toBe(true),
      );
      expect(api.calls.find((call) => call.path === "/rag/sources/text")?.body).toEqual({
        text: "algo",
      });
    });

    it("texto vazio é recusado no cliente sem chamar a API", async () => {
      const api = installFakeApi([]);
      openRag();
      const user = userEvent.setup();
      renderApp();
      await user.type(screen.getByLabelText("Texto"), "   ");
      await user.click(screen.getByRole("button", { name: "Ingerir texto" }));

      expect(screen.getByText("Cole um texto para ingerir.")).toHaveAttribute("role", "alert");
      expect(api.calls.some((call) => call.path === "/rag/sources/text")).toBe(false);
    });

    it("erro da API mostra a mensagem e mantém o texto digitado", async () => {
      installFakeApi([], { failText: { status: 503, message: "Embeddings não configurado." } });
      openRag();
      const user = userEvent.setup();
      renderApp();
      await user.type(screen.getByLabelText("Texto"), "conteúdo importante");
      await user.click(screen.getByRole("button", { name: "Ingerir texto" }));

      expect(await screen.findByText("Embeddings não configurado.")).toBeInTheDocument();
      expect(screen.getByLabelText("Texto")).toHaveValue("conteúdo importante");
      expect(screen.getByLabelText("Texto")).toHaveAttribute("aria-invalid", "true");
    });
  });

  describe("enviar arquivos", () => {
    const input = () => screen.getByLabelText("Selecionar arquivos") as HTMLInputElement;

    it("envia os arquivos um por vez, com status individual, e o erro de um não cancela os outros", async () => {
      const api = installFakeApi([], {
        failFiles: { "ruim.pdf": { status: 422, message: "PDF escaneado não é suportado." } },
      });
      openRag();
      const user = userEvent.setup();
      renderApp();

      await user.upload(input(), [
        new File(["a"], "a.txt", { type: "text/plain" }),
        new File(["b"], "ruim.pdf", { type: "application/pdf" }),
        new File(["c"], "c.md", { type: "text/markdown" }),
      ]);

      const list = await screen.findByRole("list", { name: "Envios" });
      await waitFor(() => expect(within(list).getAllByText(/Concluído/)).toHaveLength(2));
      expect(within(list).getByText(/PDF escaneado não é suportado/)).toBeInTheDocument();
      expect(api.maxParallel()).toBe(1);
      expect(api.calls.filter((call) => call.path === "/rag/sources/file")).toHaveLength(3);
      expect(await screen.findByText("2 fontes")).toBeInTheDocument();
    });

    it("'Tentar de novo' reenvia só o arquivo que falhou", async () => {
      const failFiles: Options["failFiles"] = {
        "ruim.txt": { status: 502, message: "Falha na OpenAI." },
      };
      const api = installFakeApi([], { failFiles });
      openRag();
      const user = userEvent.setup();
      renderApp();

      await user.upload(input(), new File(["x"], "ruim.txt", { type: "text/plain" }));
      const retry = await screen.findByRole("button", { name: /Tentar de novo/ });

      delete failFiles["ruim.txt"];
      await user.click(retry);

      await waitFor(() => expect(screen.getByText(/Concluído/)).toBeInTheDocument());
      expect(api.calls.filter((call) => call.path === "/rag/sources/file")).toHaveLength(2);
    });

    it("valida no cliente: extensão, arquivo vazio e tamanho, sem chamar a API", async () => {
      const api = installFakeApi([]);
      openRag();
      const user = userEvent.setup({ applyAccept: false });
      renderApp();

      const big = new File(["x"], "grande.txt", { type: "text/plain" });
      Object.defineProperty(big, "size", { value: 10 * 1024 * 1024 + 1 });
      await user.upload(input(), [new File(["x"], "virus.exe"), new File([], "vazio.txt"), big]);

      const list = await screen.findByRole("list", { name: "Envios" });
      expect(within(list).getByText(/Formato não suportado/)).toBeInTheDocument();
      expect(within(list).getByText(/O arquivo está vazio/)).toBeInTheDocument();
      expect(within(list).getByText(/O arquivo passa de 10 MB/)).toBeInTheDocument();
      expect(
        within(list).queryByRole("button", { name: /Tentar de novo/ }),
      ).not.toBeInTheDocument();
      expect(api.calls.some((call) => call.path === "/rag/sources/file")).toBe(false);
    });

    it("mais de 10 arquivos: mensagem e nenhum envio", async () => {
      const api = installFakeApi([]);
      openRag();
      const user = userEvent.setup({ applyAccept: false });
      renderApp();

      const files = Array.from(
        { length: 11 },
        (_, i) => new File(["x"], `f${i}.txt`, { type: "text/plain" }),
      );
      await user.upload(input(), files);

      expect(screen.getByText("No máximo 10 arquivos por vez.")).toHaveAttribute("role", "alert");
      expect(api.calls.some((call) => call.path === "/rag/sources/file")).toBe(false);
    });
  });

  describe("remover fonte", () => {
    it("pede confirmação, remove e atualiza a lista; cancelar não chama a API", async () => {
      const api = installFakeApi([manual]);
      openRag();
      const user = userEvent.setup();
      renderApp();
      await screen.findByText("Manual do produto");

      await user.click(screen.getByRole("button", { name: "Remover fonte Manual do produto" }));
      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByText(/não pode ser desfeita/)).toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
      expect(api.calls.some((call) => call.method === "DELETE")).toBe(false);

      await user.click(screen.getByRole("button", { name: "Remover fonte Manual do produto" }));
      await user.click(await screen.findByRole("button", { name: "Remover fonte" }));

      await waitFor(() => expect(api.calls.some((call) => call.method === "DELETE")).toBe(true));
      expect(await screen.findByText("Nenhuma fonte ainda")).toBeInTheDocument();
    });
  });

  describe("testar a busca", () => {
    it("mostra os trechos com fonte e relevância; sem resultado mostra a mensagem vazia", async () => {
      installFakeApi([manual], {
        results: [
          {
            sourceId: manual.id,
            sourceName: "Manual do produto",
            chunkIndex: 2,
            score: 0.8123,
            text: "A garantia é de um ano.",
          },
        ],
      });
      openRag();
      const user = userEvent.setup();
      renderApp();

      await user.type(screen.getByLabelText("Pergunta"), "garantia");
      await user.click(screen.getByRole("button", { name: "Buscar" }));

      expect(await screen.findByText("A garantia é de um ano.")).toBeInTheDocument();
      expect(screen.getByText(/trecho 3 · relevância 0,812/)).toBeInTheDocument();
    });

    it("sem resultados mostra 'Nada encontrado'", async () => {
      installFakeApi([manual]);
      openRag();
      const user = userEvent.setup();
      renderApp();
      await user.type(screen.getByLabelText("Pergunta"), "qualquer");
      await user.click(screen.getByRole("button", { name: "Buscar" }));
      expect(
        await screen.findByText("Nada encontrado na base de conhecimento."),
      ).toBeInTheDocument();
    });
  });
});
