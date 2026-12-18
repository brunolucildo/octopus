import { API_URL } from "@/lib/config";

export type ApiErrorKind = "network" | "http" | "invalid-response";

type ApiErrorInit = {
  kind: ApiErrorKind;
  message: string;
  status?: number;
  details?: string[];
  retryAfterSeconds?: number;
};

/** Erro padronizado do client: mensagens já prontas para exibir em pt-BR. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | undefined;
  /** Mensagens individuais devolvidas pela API em erros de validação (400). */
  readonly details: string[];
  /** Espera pedida pela API em `429` (cabeçalho `Retry-After`). */
  readonly retryAfterSeconds: number | undefined;

  constructor({ kind, message, status, details = [], retryAfterSeconds }: ApiErrorInit) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
    this.status = status;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const NETWORK_MESSAGE =
  "Não foi possível conectar à API. Verifique se ela está em execução e tente novamente.";
const SERVER_MESSAGE = "A API encontrou um erro interno. Tente novamente em instantes.";
const INVALID_RESPONSE_MESSAGE = "A API devolveu uma resposta inesperada. Tente novamente.";
const UNKNOWN_HTTP_MESSAGE = "A API não conseguiu concluir a operação.";

async function readErrorMessages(response: Response): Promise<string[]> {
  try {
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null || !("message" in body)) return [];
    const { message } = body;
    if (typeof message === "string") return [message];
    if (Array.isArray(message))
      return message.filter((item): item is string => typeof item === "string");
  } catch {
    // Corpo ausente ou que não é JSON: cai na mensagem padrão do status.
  }
  return [];
}

/**
 * 502 e 503 são falhas de dependência (OpenAI, Pinecone) com mensagem própria da API, pensada para o
 * operador (ex.: "suba o Docker"); os demais 5xx seguem com a mensagem genérica, sem detalhe técnico.
 */
const READABLE_SERVER_STATUSES: ReadonlySet<number> = new Set([502, 503]);

async function toHttpError(response: Response): Promise<ApiError> {
  const { status } = response;
  if (status >= 500 && !READABLE_SERVER_STATUSES.has(status)) {
    return new ApiError({ kind: "http", status, message: SERVER_MESSAGE });
  }
  const details = await readErrorMessages(response);
  if (status >= 500) {
    return new ApiError({
      kind: "http",
      status,
      message: details.join(" ") || SERVER_MESSAGE,
      details,
    });
  }
  const retryAfter = Number(response.headers.get("Retry-After"));
  return new ApiError({
    kind: "http",
    status,
    message: details.join(" ") || UNKNOWN_HTTP_MESSAGE,
    details,
    ...(status === 429 && Number.isFinite(retryAfter) && retryAfter > 0
      ? { retryAfterSeconds: retryAfter }
      : {}),
  });
}

/** Disparado quando qualquer chamada (fora de `/auth/*`) recebe `401`: a sessão acabou (spec 0014, R10). */
export const UNAUTHORIZED_EVENT = "auth:unauthorized";

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  /** Objeto (enviado como JSON) ou `FormData` (multipart; o navegador define o `Content-Type`). */
  body?: unknown;
  signal?: AbortSignal;
};

/** Transporte comum: credenciais, corpo, falha de rede e erro HTTP (com o aviso de sessão expirada). */
async function send(
  path: string,
  { method = "GET", body, signal }: RequestOptions,
  accept: string,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      signal,
      // A sessão vai num cookie HttpOnly: o JavaScript do app nunca lê a credencial.
      credentials: "include",
      headers: {
        Accept: accept,
        ...(body === undefined || body instanceof FormData
          ? {}
          : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError({ kind: "network", message: NETWORK_MESSAGE });
  }

  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("/auth/")) {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
    throw await toHttpError(response);
  }
  return response;
}

/**
 * Faz a chamada HTTP e devolve o JSON bruto (`undefined` em 204).
 * Quem chama valida o formato com um schema; este client só trata transporte e erros.
 */
export async function apiRequest(path: string, options: RequestOptions = {}): Promise<unknown> {
  const response = await send(path, options, "application/json");
  if (response.status === 204) return undefined;

  try {
    return await response.json();
  } catch {
    throw new ApiError({
      kind: "invalid-response",
      status: response.status,
      message: INVALID_RESPONSE_MESSAGE,
    });
  }
}

/**
 * Chamada que responde `text/event-stream` (chat, spec 0019). Recusas antes do stream chegam em JSON e viram
 * `ApiError` como em `apiRequest`; aceita, devolve o corpo para leitura incremental.
 */
export async function apiStream(
  path: string,
  options: RequestOptions = {},
): Promise<ReadableStream<Uint8Array>> {
  const response = await send(path, options, "text/event-stream");
  const type = response.headers.get("Content-Type") ?? "";
  if (!type.includes("text/event-stream") || response.body === null) {
    throw new ApiError({
      kind: "invalid-response",
      status: response.status,
      message: INVALID_RESPONSE_MESSAGE,
    });
  }
  return response.body;
}

export function invalidResponseError(): ApiError {
  return new ApiError({ kind: "invalid-response", message: INVALID_RESPONSE_MESSAGE });
}
