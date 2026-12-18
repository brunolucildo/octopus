import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNAUTHORIZED_EVENT } from "@/lib/api-client";
import {
  connectTelemetry,
  reconnectDelay,
  RECONNECT_MAX_MS,
  telemetryUrl,
  WS_CLOSE_UNAUTHORIZED,
} from "./telemetry-socket";

class FakeSocket extends EventTarget {
  closed = false;
  constructor(readonly url: string) {
    super();
  }
  open() {
    this.dispatchEvent(new Event("open"));
  }
  message(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: typeof data === "string" ? data : JSON.stringify(data) }));
  }
  drop(code = 1006) {
    this.dispatchEvent(new CloseEvent("close", { code }));
  }
  close() {
    this.closed = true;
  }
}

const event = {
  agentId: "a",
  runId: "r1",
  type: "run.started",
  occurredAt: "2026-12-17T12:00:00.000Z",
  payload: { origin: "manual", resumed: false },
};

describe("connectTelemetry (spec 0018, R16)", () => {
  let sockets: FakeSocket[];
  const createSocket = (url: string) => {
    const socket = new FakeSocket(url);
    sockets.push(socket);
    return socket as unknown as WebSocket;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    sockets = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("monta a URL ws a partir da URL da API", () => {
    expect(telemetryUrl("http://localhost:3002")).toBe("ws://localhost:3002/agents/telemetry");
    expect(telemetryUrl("https://api.exemplo.test")).toBe("wss://api.exemplo.test/agents/telemetry");
  });

  it("o backoff dobra até o teto", () => {
    const fixed = () => 1;
    expect(reconnectDelay(0, fixed)).toBe(1000);
    expect(reconnectDelay(3, fixed)).toBe(8000);
    expect(reconnectDelay(20, fixed)).toBe(RECONNECT_MAX_MS);
  });

  it("entrega eventos válidos, ignora os inválidos e avisa a abertura", () => {
    const onEvent = vi.fn();
    const onOpen = vi.fn();
    const onStatus = vi.fn();
    connectTelemetry({ onEvent, onOpen, onStatus }, { url: "ws://x", createSocket });

    expect(onStatus).toHaveBeenLastCalledWith("connecting");
    sockets[0]?.open();
    expect(onStatus).toHaveBeenLastCalledWith("connected");
    expect(onOpen).toHaveBeenCalledTimes(1);

    sockets[0]?.message(event);
    sockets[0]?.message("não é json");
    sockets[0]?.message({ type: "outro" });
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith(event);
  });

  it("caiu: indica reconectando, tenta de novo com backoff e recarrega ao reabrir", () => {
    const onOpen = vi.fn();
    const onStatus = vi.fn();
    connectTelemetry({ onEvent: vi.fn(), onOpen, onStatus }, { url: "ws://x", createSocket });
    sockets[0]?.open();

    sockets[0]?.drop();
    expect(onStatus).toHaveBeenLastCalledWith("reconnecting");
    expect(sockets).toHaveLength(1);

    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    sockets[1]?.open();
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(onStatus).toHaveBeenLastCalledWith("connected");
  });

  it("sessão recusada (4401): para de tentar e avisa o app", () => {
    const onStatus = vi.fn();
    const unauthorized = vi.fn();
    window.addEventListener(UNAUTHORIZED_EVENT, unauthorized);
    connectTelemetry({ onEvent: vi.fn(), onOpen: vi.fn(), onStatus }, { url: "ws://x", createSocket });

    sockets[0]?.drop(WS_CLOSE_UNAUTHORIZED);
    vi.advanceTimersByTime(60_000);

    expect(onStatus).toHaveBeenLastCalledWith("unauthorized");
    expect(sockets).toHaveLength(1);
    expect(unauthorized).toHaveBeenCalledTimes(1);
    window.removeEventListener(UNAUTHORIZED_EVENT, unauthorized);
  });

  it("encerrar fecha o socket e cancela a reconexão pendente", () => {
    const stop = connectTelemetry({ onEvent: vi.fn(), onOpen: vi.fn(), onStatus: vi.fn() }, { url: "ws://x", createSocket });
    sockets[0]?.drop();
    stop();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);

    const stop2 = connectTelemetry({ onEvent: vi.fn(), onOpen: vi.fn(), onStatus: vi.fn() }, { url: "ws://x", createSocket });
    stop2();
    expect(sockets[1]?.closed).toBe(true);
  });
});
