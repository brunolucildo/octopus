import { apiRequest, invalidResponseError } from "@/lib/api-client";
import { visualizationStateResponseSchema, type VisualizationAgent } from "./types";

export async function getVisualizationState(signal?: AbortSignal): Promise<VisualizationAgent[]> {
  const result = visualizationStateResponseSchema.safeParse(
    await apiRequest("/agents/visualization-state", { signal }),
  );
  if (!result.success) throw invalidResponseError();
  return result.data.agents;
}
