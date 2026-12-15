import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { emitMascotEvent } from "@/features/mascot/events";
import { ApiError } from "@/lib/api-client";
import { createAgent, deleteAgent, getAgent, listAgents, updateAgent } from "./api";
import type { Agent, AgentStatus, CreateAgentPayload, UpdateAgentPayload } from "./types";

export const agentKeys = {
  all: ["agents"] as const,
  list: () => [...agentKeys.all, "list"] as const,
  detail: (id: string) => [...agentKeys.all, "detail", id] as const,
};

/** Erros 4xx são definitivos (não adianta repetir); rede e 5xx tentam uma vez a mais. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status !== undefined && error.status < 500) return false;
  return failureCount < 1;
}

export function useAgentsQuery() {
  return useQuery({
    queryKey: agentKeys.list(),
    queryFn: ({ signal }) => listAgents(signal),
  });
}

/** Detalhe vem do cache da lista enquanto `GET /agents/:id` confirma que o agente ainda existe. */
export function useAgentQuery(id: string | null) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: agentKeys.detail(id ?? ""),
    queryFn: ({ signal }) => getAgent(id ?? "", signal),
    enabled: id !== null,
    placeholderData: () =>
      queryClient.getQueryData<Agent[]>(agentKeys.list())?.find((agent) => agent.id === id),
  });
}

export function useCreateAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateAgentPayload) => createAgent(payload),
    onSuccess: (agent) => {
      emitMascotEvent("agent-created");
      queryClient.setQueryData(agentKeys.detail(agent.id), agent);
      return queryClient.invalidateQueries({ queryKey: agentKeys.list() });
    },
  });
}

export function useUpdateAgent(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: UpdateAgentPayload) => updateAgent(id, payload),
    onSuccess: (agent) => {
      queryClient.setQueryData(agentKeys.detail(id), agent);
      return queryClient.invalidateQueries({ queryKey: agentKeys.list() });
    },
  });
}

type StatusChange = { id: string; status: AgentStatus };
type ApprovalChange = { id: string; requiresApproval: boolean };

/**
 * Mutação otimista de um campo do agente, direto da lista ou do detalhe: a tela muda na hora e volta
 * ao estado anterior se a API recusar.
 */
function useOptimisticAgentChange<TChange extends { id: string }>(
  save: (change: TChange) => Promise<Agent>,
  patchOf: (change: TChange) => Partial<Agent>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: save,
    onMutate: async (change: TChange) => {
      await queryClient.cancelQueries({ queryKey: agentKeys.all });
      const previousList = queryClient.getQueryData<Agent[]>(agentKeys.list());
      const previousDetail = queryClient.getQueryData<Agent>(agentKeys.detail(change.id));
      const patch = patchOf(change);
      queryClient.setQueryData<Agent[]>(agentKeys.list(), (list) =>
        list?.map((agent) => (agent.id === change.id ? { ...agent, ...patch } : agent)),
      );
      queryClient.setQueryData<Agent>(agentKeys.detail(change.id), (agent) =>
        agent ? { ...agent, ...patch } : agent,
      );
      return { previousList, previousDetail };
    },
    onError: (_error, { id }, context) => {
      queryClient.setQueryData(agentKeys.list(), context?.previousList);
      queryClient.setQueryData(agentKeys.detail(id), context?.previousDetail);
    },
    onSuccess: (agent) => {
      queryClient.setQueryData(agentKeys.detail(agent.id), agent);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: agentKeys.list() }),
  });
}

/** Ativa/desativa um agente direto da lista ou do detalhe (otimista, com volta se a API recusar). */
export function useSetAgentStatus() {
  return useOptimisticAgentChange<StatusChange>(
    ({ id, status }) => updateAgent(id, { status }),
    ({ status }) => ({ status }),
  );
}

/** Liga/desliga "Exigir aprovação" direto da lista ou do detalhe (otimista, com volta se a API recusar). */
export function useSetAgentApproval() {
  return useOptimisticAgentChange<ApprovalChange>(
    ({ id, requiresApproval }) => updateAgent(id, { requiresApproval }),
    ({ requiresApproval }) => ({ requiresApproval }),
  );
}

export function useDeleteAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteAgent(id),
    onSuccess: (_data, id) => {
      emitMascotEvent("agent-removed");
      queryClient.removeQueries({ queryKey: agentKeys.detail(id) });
      return queryClient.invalidateQueries({ queryKey: agentKeys.list() });
    },
  });
}
