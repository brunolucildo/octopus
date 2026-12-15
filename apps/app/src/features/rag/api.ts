import { z } from "zod";
import { apiRequest, invalidResponseError } from "@/lib/api-client";
import { searchResponseSchema, sourceSchema, type SearchResult, type Source } from "./types";

function parseWith<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw invalidResponseError();
  return result.data;
}

export async function listSources(signal?: AbortSignal): Promise<Source[]> {
  return parseWith(z.array(sourceSchema), await apiRequest("/rag/sources", { signal }));
}

export async function createTextSource(payload: { name?: string; text: string }): Promise<Source> {
  return parseWith(
    sourceSchema,
    await apiRequest("/rag/sources/text", { method: "POST", body: payload }),
  );
}

export async function createFileSource(file: File): Promise<Source> {
  const form = new FormData();
  form.append("file", file);
  return parseWith(
    sourceSchema,
    await apiRequest("/rag/sources/file", { method: "POST", body: form }),
  );
}

export async function deleteSource(id: string): Promise<void> {
  await apiRequest(`/rag/sources/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function searchKnowledge(query: string): Promise<SearchResult[]> {
  const body = parseWith(
    searchResponseSchema,
    await apiRequest("/rag/search", { method: "POST", body: { query } }),
  );
  return body.results;
}
