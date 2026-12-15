import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ApiError } from "@/lib/api-client";
import { emitMascotEvent } from "@/features/mascot/events";
import { approveRun, getRun, listRuns, rejectRun, runAgent } from "./api";
import { runSchema, type Run, type RunDetail } from "./types";

export const runKeys = {
  all: ["runs"] as const,
  list: (agentId: string) => [...runKeys.all, agentId] as const,
  /**
   * Fora do prefixo de `list` de propósito: o `POST` invalida a lista e isso não pode revalidar
   * o detalhe já semeado com os passos da resposta.
   */
  detail: (agentId: string, runId: string) => ["run-detail", agentId, runId] as const,
};

export function useRunsQuery(agentId: string) {
  return useQuery({
    queryKey: runKeys.list(agentId),
    queryFn: ({ signal }) => listRuns(agentId, signal),
  });
}

/**
 * Passos de um run. Um run terminado não muda, então o cache nunca fica velho (`staleTime`
 * infinito). Run aguardando aprovação pode ser decidido em outra aba ou expirar: nunca é "novo".
 */
export function useRunDetailQuery(agentId: string, runId: string) {
  return useQuery({
    queryKey: runKeys.detail(agentId, runId),
    queryFn: ({ signal }) => getRun(agentId, runId, signal),
    staleTime: ({ state }) => (state.data?.status === "awaiting_approval" ? 0 : Infinity),
  });
}

/** Guarda o run devolvido pela API: detalhe com os passos e resumo na lista (nova ou existente). */
function storeRun(queryClient: QueryClient, agentId: string, run: RunDetail): Promise<void> {
  // O detalhe já vem com os passos: abrir o painel não precisa de nova requisição.
  queryClient.setQueryData(runKeys.detail(agentId, run.id), run);
  // A lista guarda só o resumo (o `parse` descarta `steps`).
  const summary = runSchema.parse(run);
  queryClient.setQueryData<Run[]>(runKeys.list(agentId), (current = []) =>
    current.some((item) => item.id === run.id)
      ? current.map((item) => (item.id === run.id ? summary : item))
      : [summary, ...current],
  );
  return queryClient.invalidateQueries({ queryKey: runKeys.list(agentId) });
}

function emitOutcome(run: RunDetail) {
  // Run pausado ainda não terminou: a Palmeirinha só reage ao desfecho.
  if (run.status === "awaiting_approval") return;
  // A API devolve o run que falhou como sucesso HTTP com `status = "failed"`.
  emitMascotEvent(run.status === "failed" ? "run-failed" : "run-completed");
}

/**
 * Roda o agente. O `onSuccess` fica na definição do hook (e não em `mutate`) para o run entrar
 * no histórico mesmo se o painel for fechado enquanto a API ainda executa.
 */
export function useRunAgent(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input?: string) => runAgent(agentId, input),
    onMutate: () => emitMascotEvent("run-started"),
    onError: () => emitMascotEvent("run-failed"),
    onSuccess: (run) => {
      emitOutcome(run);
      return storeRun(queryClient, agentId, run);
    },
  });
}

/** 404 e 409 dizem que o run mudou fora desta tela (decidido, expirado, agente removido): revalida. */
function refreshAfterConflict(
  queryClient: QueryClient,
  agentId: string,
  runId: string,
  error: unknown,
) {
  if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
    void queryClient.invalidateQueries({ queryKey: runKeys.list(agentId) });
    void queryClient.invalidateQueries({ queryKey: runKeys.detail(agentId, runId) });
  }
}

/** Aprova o run pendente; a resposta traz o próximo desfecho (terminal ou nova pausa). */
export function useApproveRun(agentId: string, runId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => approveRun(agentId, runId),
    onMutate: () => emitMascotEvent("run-started"),
    onError: (error) => refreshAfterConflict(queryClient, agentId, runId, error),
    onSuccess: (run) => {
      emitOutcome(run);
      return storeRun(queryClient, agentId, run);
    },
  });
}

/** Rejeita o run pendente; ele termina como falho (motivo "Rejeitado"). */
export function useRejectRun(agentId: string, runId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reason?: string) => rejectRun(agentId, runId, reason),
    onError: (error) => refreshAfterConflict(queryClient, agentId, runId, error),
    onSuccess: (run) => storeRun(queryClient, agentId, run),
  });
}
