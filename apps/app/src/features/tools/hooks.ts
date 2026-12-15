import { useQuery } from "@tanstack/react-query";
import { shouldRetry } from "@/features/agents/hooks";
import { listTools } from "./api";

export const toolKeys = {
  list: () => ["tools", "list"] as const,
};

/** Catálogo de tools que um agente pode receber; muda só com um deploy, então fica em cache. */
export function useToolsQuery() {
  return useQuery({
    queryKey: toolKeys.list(),
    queryFn: ({ signal }) => listTools(signal),
    retry: shouldRetry,
    staleTime: 5 * 60 * 1000,
  });
}
