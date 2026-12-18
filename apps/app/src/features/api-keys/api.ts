import { z } from "zod";
import { apiRequest, invalidResponseError } from "@/lib/api-client";
import {
  apiKeyViewSchema,
  createdApiKeySchema,
  type ApiKeyView,
  type CreatedApiKey,
} from "./types";

function parseWith<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw invalidResponseError();
  return result.data;
}

export async function listApiKeys(signal?: AbortSignal): Promise<ApiKeyView[]> {
  return parseWith(z.array(apiKeyViewSchema), await apiRequest("/auth/api-keys", { signal }));
}

export async function createApiKey(name: string): Promise<CreatedApiKey> {
  return parseWith(
    createdApiKeySchema,
    await apiRequest("/auth/api-keys", { method: "POST", body: { name } }),
  );
}

export async function revokeApiKey(id: string): Promise<void> {
  await apiRequest(`/auth/api-keys/${encodeURIComponent(id)}`, { method: "DELETE" });
}
