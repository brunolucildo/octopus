import { describe, expect, it } from "vitest";
import { parseChatEvent } from "./api";
import { readSseEvents, type RawSseEvent } from "./sse";

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(chunks: string[]): Promise<RawSseEvent[]> {
  const events: RawSseEvent[] = [];
  for await (const event of readSseEvents(streamOf(chunks))) events.push(event);
  return events;
}

describe("readSseEvents", () => {
  it("monta eventos partidos em qualquer ponto, na ordem", async () => {
    const events = await collect([
      'event: route\ndata: {"agentId":"a","agen',
      'tName":"Clima"}\n\nevent: del',
      'ta\ndata: {"text":"Olá"}\n',
      "\n",
    ]);

    expect(events).toEqual([
      { event: "route", data: '{"agentId":"a","agentName":"Clima"}' },
      { event: "delta", data: '{"text":"Olá"}' },
    ]);
  });

  it("junta data em várias linhas, aceita CRLF e ignora comentários e blocos sem data", async () => {
    const events = await collect([": ping\n\nevent: x\r\ndata: a\r\ndata: b\r\n\r\nevent: vazio\n\n"]);

    expect(events).toEqual([{ event: "x", data: "a\nb" }]);
  });

  it("descarta um evento incompleto no fim do stream", async () => {
    expect(await collect(['event: delta\ndata: {"text":"x"}'])).toEqual([]);
  });
});

describe("parseChatEvent", () => {
  it("valida os campos mínimos de cada evento", () => {
    expect(parseChatEvent("delta", '{"text":"oi"}')).toEqual({ type: "delta", text: "oi" });
    expect(parseChatEvent("error", '{"message":"x","rule":"pii"}')).toEqual({
      type: "error",
      message: "x",
      rule: "pii",
    });
    expect(parseChatEvent("done", '{"runId":"r","status":"completed","output":null}')).toEqual({
      type: "done",
      runId: "r",
      status: "completed",
      output: null,
    });
  });

  it("ignora evento desconhecido, JSON inválido ou fora do contrato", () => {
    expect(parseChatEvent("ping", "{}")).toBeNull();
    expect(parseChatEvent("delta", "não é json")).toBeNull();
    expect(parseChatEvent("route", '{"agentId":1}')).toBeNull();
  });
});
