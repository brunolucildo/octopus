import { UNAUTHORIZED_EVENT } from "@/lib/api-client";
import { API_URL } from "@/lib/config";
import { telemetryEventSchema, type ConnectionStatus, type TelemetryEvent } from "./types";

/** Caminho do canal na API (mesma porta do HTTP). */
export const TELEMETRY_PATH = "/agents/telemetry";
/** Fechamento da API para sessão ausente, inválida ou encerrada. */
export const WS_CLOSE_UNAUTHORIZED = 4401;

export const RECONNECT_BASE_MS = 1_000;
export const RECONNECT_MAX_MS = 30_000;

/** `http(s)://host` da API → `ws(s)://host/agents/telemetry`. */
export function telemetryUrl(apiUrl: string = API_URL): string {
  return `${apiUrl.replace(/^http/, "ws")}${TELEMETRY_PATH}`;
}

/** Espera antes da tentativa `attempt` (0, 1, 2…): dobra a cada falha até o teto, com até 20% de variação. */
export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempt);
  return Math.round(base * (0.8 + random() * 0.2));
}

type Handlers = {
  onEvent: (event: TelemetryEvent) => void;
  onStatus: (status: ConnectionStatus) => void;
  /** Conexão (re)aberta: hora de recarregar o estado base para não perder o que passou (R16). */
  onOpen: () => void;
};

type Options = { url?: string; createSocket?: (url: string) => WebSocket };

/**
 * Mantém o WebSocket da telemetria aberto: reconecta com backoff quando cai e para de tentar quando a API
 * recusa a sessão. Devolve a função que encerra tudo.
 */
export function connectTelemetry(handlers: Handlers, options: Options = {}): () => void {
  const url = options.url ?? telemetryUrl();
  const createSocket = options.createSocket ?? ((target: string) => new WebSocket(target));
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let stopped = false;

  function open() {
    timer = null;
    handlers.onStatus(attempt === 0 ? "connecting" : "reconnecting");
    const current = createSocket(url);
    socket = current;

    current.addEventListener("open", () => {
      attempt = 0;
      handlers.onStatus("connected");
      handlers.onOpen();
    });
    current.addEventListener("message", (message: MessageEvent) => {
      if (typeof message.data !== "string") return;
      let data: unknown;
      try {
        data = JSON.parse(message.data);
      } catch {
        return;
      }
      const parsed = telemetryEventSchema.safeParse(data);
      if (parsed.success) handlers.onEvent(parsed.data);
    });
    current.addEventListener("close", (event: CloseEvent) => {
      if (stopped || socket !== current) return;
      socket = null;
      if (event.code === WS_CLOSE_UNAUTHORIZED) {
        handlers.onStatus("unauthorized");
        window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
        return;
      }
      handlers.onStatus("reconnecting");
      timer = setTimeout(open, reconnectDelay(attempt));
      attempt += 1;
    });
  }

  open();

  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    socket?.close();
    socket = null;
  };
}
