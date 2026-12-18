import { z } from "zod";
import { apiStream } from "@/lib/api-client";
import { readSseEvents } from "./sse";

/** Eventos do `POST /chat` (spec 0019, R10): `route` → `delta`* → `done` ou `error`. */
export type ChatStreamEvent =
  | { type: "route"; agentId: string; agentName: string }
  | { type: "delta"; text: string }
  | { type: "done"; runId: string; status: string; output: string | null }
  | { type: "error"; message: string; rule?: string };

const schemas = {
  route: z.object({ agentId: z.string(), agentName: z.string() }),
  delta: z.object({ text: z.string() }),
  done: z.object({ runId: z.string(), status: z.string(), output: z.string().nullable() }),
  error: z.object({ message: z.string(), rule: z.string().optional() }),
} as const;

/** Evento conhecido e válido, ou `null` (evento desconhecido ou fora do contrato é ignorado). */
export function parseChatEvent(event: string, data: string): ChatStreamEvent | null {
  if (!(event in schemas)) return null;
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    return null;
  }
  const type = event as keyof typeof schemas;
  const parsed = schemas[type].safeParse(json);
  return parsed.success ? ({ type, ...parsed.data } as ChatStreamEvent) : null;
}

/**
 * Envia **só** a mensagem atual (R19) e entrega os eventos em ordem. Recusas antes do stream lançam `ApiError`
 * (mensagem pronta para o form); `onAccepted` avisa quando a API aceitou e o stream abriu.
 */
export async function sendChatMessage(
  message: string,
  {
    signal,
    onAccepted,
    onEvent,
  }: { signal?: AbortSignal; onAccepted?: () => void; onEvent: (event: ChatStreamEvent) => void },
): Promise<void> {
  const body = await apiStream("/chat", { method: "POST", body: { message }, signal });
  onAccepted?.();
  for await (const raw of readSseEvents(body)) {
    const event = parseChatEvent(raw.event, raw.data);
    if (event !== null) onEvent(event);
  }
}
