import { API_URL } from "@/lib/config";

export type ApiErrorKind = "network" | "http" | "invalid-response";

type ApiErrorInit = {
  kind: ApiErrorKind;
  message: string;
  status?: number;
  details?: string[];
};

/** Erro padronizado do client: mensagens já prontas para exibir em pt-BR. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | undefined;
  /** Mensagens individuais devolvidas pela API em erros de validação (400). */
  readonly details: string[];

  constructor({ kind, message, status, details = [] }: ApiErrorInit) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
    this.status = status;
    this.details = details;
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
  return new ApiError({
    kind: "http",
    status,
    message: details.join(" ") || UNKNOWN_HTTP_MESSAGE,
    details,
  });
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  /** Objeto (enviado como JSON) ou `FormData` (multipart; o navegador define o `Content-Type`). */
  body?: unknown;
  signal?: AbortSignal;
};

/**
 * Faz a chamada HTTP e devolve o JSON bruto (`undefined` em 204).
 * Quem chama valida o formato com um schema; este client só trata transporte e erros.
 */
export async function apiRequest(
  path: string,
  { method = "GET", body, signal }: RequestOptions = {},
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      signal,
      headers: {
        Accept: "application/json",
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

  if (!response.ok) throw await toHttpError(response);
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

export function invalidResponseError(): ApiError {
  return new ApiError({ kind: "invalid-response", message: INVALID_RESPONSE_MESSAGE });
}
