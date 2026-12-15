import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "./api-client";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("apiRequest", () => {
  it("chama a base da API com JSON e devolve o corpo", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([{ id: "1" }]));
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest("/agents")).resolves.toEqual([{ id: "1" }]);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://localhost:3002/agents");
    expect(init.method).toBe("GET");
  });

  it("envia o corpo como JSON com Content-Type", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: "1" }, 201));
    vi.stubGlobal("fetch", fetchMock);

    await apiRequest("/agents", { method: "POST", body: { name: "A" } });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe('{"name":"A"}');
    expect(init.headers).toMatchObject({ "Content-Type": "application/json" });
  });

  it("devolve undefined em 204", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(apiRequest("/agents/1", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it('transforma falha de rede em erro "network" com mensagem em pt-BR', async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    const error = await apiRequest("/agents").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "network" });
    expect((error as ApiError).message).toContain("Não foi possível conectar à API");
  });

  it("junta as mensagens de validação do 400 e guarda cada uma em details", async () => {
    const body = {
      message: ["name: Nome é obrigatório.", 'Unrecognized key: "foo"'],
      statusCode: 400,
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body, 400)));

    const error = (await apiRequest("/agents", { method: "POST", body: {} }).catch(
      (e: unknown) => e,
    )) as ApiError;

    expect(error.status).toBe(400);
    expect(error.details).toEqual(["name: Nome é obrigatório.", 'Unrecognized key: "foo"']);
  });

  it("mantém a mensagem em texto do 409", async () => {
    const body = { message: "Já existe um agente com este nome.", statusCode: 409 };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body, 409)));

    const error = (await apiRequest("/agents", { method: "POST", body: {} }).catch(
      (e: unknown) => e,
    )) as ApiError;

    expect(error.status).toBe(409);
    expect(error.message).toBe("Já existe um agente com este nome.");
  });

  it("esconde detalhes técnicos de erros 5xx", async () => {
    const body = { message: "connect ECONNREFUSED 127.0.0.1:5432", statusCode: 500 };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body, 500)));

    const error = (await apiRequest("/agents").catch((e: unknown) => e)) as ApiError;

    expect(error.status).toBe(500);
    expect(error.message).not.toContain("ECONNREFUSED");
    expect(error.message).toContain("erro interno");
  });

  it("mostra a mensagem da API em 502 e 503 (falha de dependência), mas não nos demais 5xx", async () => {
    for (const status of [502, 503]) {
      const body = { message: "Base vetorial indisponível. Suba o Docker.", statusCode: status };
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(body, status)));
      const error = (await apiRequest("/rag/sources").catch((e: unknown) => e)) as ApiError;
      expect(error.status).toBe(status);
      expect(error.message).toBe("Base vetorial indisponível. Suba o Docker.");
    }
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ message: "detalhe técnico" }, 504)),
    );
    const generic = (await apiRequest("/agents").catch((e: unknown) => e)) as ApiError;
    expect(generic.message).toContain("erro interno");
  });

  it("envia FormData sem Content-Type (o navegador define o boundary)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: "1" }, 201));
    vi.stubGlobal("fetch", fetchMock);
    const form = new FormData();
    form.append("file", new File(["oi"], "a.txt"));

    await apiRequest("/rag/sources/file", { method: "POST", body: form });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe(form);
    expect(init.headers).not.toHaveProperty("Content-Type");
  });
});
