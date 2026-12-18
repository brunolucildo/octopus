import { z } from "zod";
import { apiRequest, apiStream, invalidResponseError } from "@/lib/api-client";
import { readSseEvents } from "@/features/chat/sse";

/** Cliente do agente pessoal (spec 0022). Formatos conferidos com zod: a API é a fonte da verdade. */

const conversationSchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ConversationSummary = z.infer<typeof conversationSchema>;

const messageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  mode: z.enum(["text", "audio"]),
  content: z.string(),
  createdAt: z.string(),
});
export type StoredMessage = z.infer<typeof messageSchema>;

const approvalSchema = z.object({
  approvalId: z.string(),
  sql: z.string(),
  summary: z.string(),
  expiresAt: z.string(),
  mode: z.enum(["text", "audio"]).optional(),
});
export type ApprovalView = z.infer<typeof approvalSchema>;

const detailSchema = z.object({
  conversation: conversationSchema,
  messages: z.array(messageSchema),
  pendingApprovals: z.array(approvalSchema),
});
export type ConversationDetail = z.infer<typeof detailSchema>;

const memorySchema = z.object({
  id: z.string(),
  kind: z.enum(["fact", "preference", "pattern"]),
  content: z.string(),
  confidence: z.number(),
  updatedAt: z.string(),
});
export type MemoryItem = z.infer<typeof memorySchema>;

const chunkSchema = z.object({ id: z.string(), source: z.string(), content: z.string(), createdAt: z.string() });
export type KnowledgeItem = z.infer<typeof chunkSchema>;

const consentSchema = z.object({ accepted: z.boolean(), acceptedAt: z.string().nullable() });

const audioResponseSchema = z.object({
  conversationId: z.string(),
  messageId: z.string().nullable(),
  status: z.enum(["completed", "awaiting_approval"]),
  userTranscript: z.string().nullable(),
  text: z.string(),
  audio: z.object({ mimeType: z.string(), base64: z.string() }).nullable(),
  warning: z.string().optional(),
  approvals: z.array(approvalSchema).default([]),
});
export type AudioTurn = z.infer<typeof audioResponseSchema>;

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw invalidResponseError();
  return result.data;
}

const BASE = "/personal-ai";

export async function getConsent() {
  return parse(consentSchema, await apiRequest(`${BASE}/consent`));
}
export async function acceptConsent() {
  return parse(consentSchema.extend({ accepted: z.literal(true) }), await apiRequest(`${BASE}/consent`, { method: "POST" }));
}

export async function listConversations() {
  return parse(z.array(conversationSchema), await apiRequest(`${BASE}/conversations`));
}
export async function getConversation(id: string) {
  return parse(detailSchema, await apiRequest(`${BASE}/conversations/${id}`));
}
export async function deleteConversation(id: string) {
  await apiRequest(`${BASE}/conversations/${id}`, { method: "DELETE" });
}

export async function listMemories() {
  return parse(z.array(memorySchema), await apiRequest(`${BASE}/memories`));
}
export async function updateMemory(id: string, content: string) {
  return parse(memorySchema, await apiRequest(`${BASE}/memories/${id}`, { method: "PATCH", body: { content } }));
}
export async function deleteMemory(id: string) {
  await apiRequest(`${BASE}/memories/${id}`, { method: "DELETE" });
}
export async function deleteAllMemories() {
  await apiRequest(`${BASE}/memories`, { method: "DELETE" });
}
export async function listKnowledge() {
  return parse(z.array(chunkSchema), await apiRequest(`${BASE}/knowledge`));
}
export async function deleteKnowledge(id: string) {
  await apiRequest(`${BASE}/knowledge/${id}`, { method: "DELETE" });
}
export async function deleteAllKnowledge() {
  await apiRequest(`${BASE}/knowledge`, { method: "DELETE" });
}

/** Eventos do SSE do agente pessoal: `meta` → `delta`* → `approval_required`* → `done`, ou `error`. */
export type PersonalStreamEvent =
  | { type: "meta"; conversationId: string }
  | { type: "delta"; text: string }
  | ({ type: "approval_required" } & ApprovalView)
  | { type: "done"; conversationId: string; messageId: string | null; status: "completed" | "awaiting_approval" }
  | { type: "error"; message: string; rule?: string };

const eventSchemas = {
  meta: z.object({ conversationId: z.string() }),
  delta: z.object({ text: z.string() }),
  approval_required: approvalSchema,
  done: z.object({
    conversationId: z.string(),
    messageId: z.string().nullable(),
    status: z.enum(["completed", "awaiting_approval"]),
  }),
  error: z.object({ message: z.string(), rule: z.string().optional() }),
} as const;

export function parsePersonalEvent(event: string, data: string): PersonalStreamEvent | null {
  if (!(event in eventSchemas)) return null;
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    return null;
  }
  const type = event as keyof typeof eventSchemas;
  const parsed = eventSchemas[type].safeParse(json);
  return parsed.success ? ({ type, ...parsed.data } as PersonalStreamEvent) : null;
}

type StreamHandlers = { signal?: AbortSignal; onAccepted?: () => void; onEvent: (event: PersonalStreamEvent) => void };

async function readStream(body: ReadableStream<Uint8Array>, { onEvent }: StreamHandlers) {
  for await (const raw of readSseEvents(body)) {
    const event = parsePersonalEvent(raw.event, raw.data);
    if (event !== null) onEvent(event);
  }
}

/** Mensagem de texto: recusas antes do stream lançam `ApiError`; aceita, entrega os eventos em ordem. */
export async function sendText(message: string, conversationId: string | null, handlers: StreamHandlers) {
  const body = await apiStream(`${BASE}/chat`, {
    method: "POST",
    body: { message, ...(conversationId === null ? {} : { conversationId }) },
    signal: handlers.signal,
  });
  handlers.onAccepted?.();
  await readStream(body, handlers);
}

/** Retomada de um turno de texto depois da decisão: mesmo formato do turno de origem (SSE). */
export async function decideText(approvalId: string, decision: "approve" | "reject", handlers: StreamHandlers) {
  const body = await apiStream(`${BASE}/approvals/${approvalId}/${decision}`, { method: "POST", signal: handlers.signal });
  handlers.onAccepted?.();
  await readStream(body, handlers);
}

/** Áudio: multipart com o campo `file`; a resposta é um JSON único (R4). */
export async function sendAudio(blob: Blob, conversationId: string | null, signal?: AbortSignal) {
  const form = new FormData();
  form.set("file", blob, `fala.${extensionOf(blob.type)}`);
  if (conversationId !== null) form.set("conversationId", conversationId);
  return parse(audioResponseSchema, await apiRequest(`${BASE}/chat/audio`, { method: "POST", body: form, signal }));
}

/** Retomada de um turno de áudio: JSON com o áudio da resposta. */
export async function decideAudio(approvalId: string, decision: "approve" | "reject", signal?: AbortSignal) {
  return parse(audioResponseSchema, await apiRequest(`${BASE}/approvals/${approvalId}/${decision}`, { method: "POST", signal }));
}

function extensionOf(mimeType: string): string {
  if (mimeType.includes("ogg")) return "ogg";
  if (mimeType.includes("mp4")) return "mp4";
  if (mimeType.includes("wav")) return "wav";
  return "webm";
}
