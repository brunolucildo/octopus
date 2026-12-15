import { z } from "zod";
import { apiRequest, invalidResponseError } from "@/lib/api-client";
import { agentSchema, type Agent, type CreateAgentPayload, type UpdateAgentPayload } from "./types";

function parseWith<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw invalidResponseError();
  return result.data;
}

export async function listAgents(signal?: AbortSignal): Promise<Agent[]> {
  return parseWith(z.array(agentSchema), await apiRequest("/agents", { signal }));
}

export async function getAgent(id: string, signal?: AbortSignal): Promise<Agent> {
  return parseWith(agentSchema, await apiRequest(`/agents/${encodeURIComponent(id)}`, { signal }));
}

export async function createAgent(payload: CreateAgentPayload): Promise<Agent> {
  return parseWith(agentSchema, await apiRequest("/agents", { method: "POST", body: payload }));
}

export async function updateAgent(id: string, payload: UpdateAgentPayload): Promise<Agent> {
  return parseWith(
    agentSchema,
    await apiRequest(`/agents/${encodeURIComponent(id)}`, { method: "PATCH", body: payload }),
  );
}

export async function deleteAgent(id: string): Promise<void> {
  await apiRequest(`/agents/${encodeURIComponent(id)}`, { method: "DELETE" });
}
