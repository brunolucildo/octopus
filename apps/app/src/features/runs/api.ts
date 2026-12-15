import { z } from "zod";
import { apiRequest, invalidResponseError } from "@/lib/api-client";
import { runDetailSchema, runSchema, type Run, type RunDetail } from "./types";

function parseWith<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw invalidResponseError();
  return result.data;
}

export async function listRuns(agentId: string, signal?: AbortSignal): Promise<Run[]> {
  return parseWith(
    z.array(runSchema),
    await apiRequest(`/agents/${encodeURIComponent(agentId)}/runs`, { signal }),
  );
}

/** Run com os passos do loop (spec 0008). */
export async function getRun(
  agentId: string,
  runId: string,
  signal?: AbortSignal,
): Promise<RunDetail> {
  return parseWith(
    runDetailSchema,
    await apiRequest(`/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}`, {
      signal,
    }),
  );
}

/** A API segura a requisição até a execução terminar (até 60 s) e devolve o run já gravado. */
export async function runAgent(agentId: string, input?: string): Promise<RunDetail> {
  return parseWith(
    runDetailSchema,
    await apiRequest(`/agents/${encodeURIComponent(agentId)}/runs`, {
      method: "POST",
      // Agentes cron rodam com o prompt padrão cadastrado: o corpo vai sem `input`.
      body: input === undefined ? {} : { input },
    }),
  );
}

/** Aprova o run pendente: a API executa exatamente o que foi mostrado e devolve o próximo desfecho. */
export async function approveRun(agentId: string, runId: string): Promise<RunDetail> {
  return parseWith(
    runDetailSchema,
    await apiRequest(
      `/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}/approve`,
      { method: "POST" },
    ),
  );
}

/** Rejeita o run pendente (o motivo é opcional); o run termina como falho. */
export async function rejectRun(
  agentId: string,
  runId: string,
  reason?: string,
): Promise<RunDetail> {
  return parseWith(
    runDetailSchema,
    await apiRequest(
      `/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}/reject`,
      { method: "POST", body: reason === undefined ? {} : { reason } },
    ),
  );
}
