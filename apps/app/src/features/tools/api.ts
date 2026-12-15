import { z } from "zod";
import { apiRequest, invalidResponseError } from "@/lib/api-client";
import { toolSchema, type Tool } from "./types";

export async function listTools(signal?: AbortSignal): Promise<Tool[]> {
  const result = z.array(toolSchema).safeParse(await apiRequest("/tools", { signal }));
  if (!result.success) throw invalidResponseError();
  return result.data;
}
