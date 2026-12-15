import { RotateCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { formatDateTime, formatDuration } from "@/lib/format";
import { formatTemperature } from "@/features/agents/form";
import { useRunsQuery } from "../hooks";
import { RUN_ORIGIN_LABEL, iterationsLabel, stopReasonLabel, type Run } from "../types";
import { extractQuestions } from "../questions";
import { RunQuiz } from "./run-quiz";
import { RunStatusBadge, RunText } from "./run-parts";
import { RunStepsSheet } from "./run-steps-sheet";

function RunItem({ run, isCron, isLatest }: { run: Run; isCron: boolean; isLatest: boolean }) {
  // Agente cron roda sempre com o prompt padrão (a API recusa entrada), então não há como responder.
  // Só o último run concluído tem perguntas pendentes: os anteriores já foram respondidos ou superados.
  const questions =
    isLatest && run.status === "completed" && !isCron ? extractQuestions(run.output) : [];

  return (
    <li className="grid gap-3 py-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
        <RunStatusBadge status={run.status} />
        <span translate="no" className="font-mono text-[0.8125rem]">
          {RUN_ORIGIN_LABEL[run.origin] ?? run.origin}
        </span>
        <span className="text-muted-foreground">
          {iterationsLabel(run.iterations)} · {stopReasonLabel(run.stopReason)}
        </span>
        <span className="tabular-nums text-muted-foreground">{formatDuration(run.durationMs)}</span>
        <span
          translate="no"
          className="font-mono text-[0.8125rem] text-muted-foreground"
          title="Modelo e temperatura usados neste run"
        >
          {run.model} · {formatTemperature(run.temperature)}
        </span>
        <span className="ml-auto tabular-nums text-muted-foreground">
          {formatDateTime(run.startedAt)}
        </span>
      </div>
      <RunText label="Entrada" text={run.input} />
      {run.status === "awaiting_approval" ? (
        <p className="text-sm text-muted-foreground">
          Este run aguarda a sua aprovação antes de executar qualquer tool.
        </p>
      ) : run.status === "failed" ? (
        <RunText label="Erro" text={run.error ?? "Falha sem detalhes."} tone="error" />
      ) : questions.length > 0 ? (
        // O quiz toma o lugar da saída; a saída original fica a um clique ("Ver saída do agente").
        <RunQuiz run={run} questions={questions} />
      ) : (
        <RunText label="Saída" text={run.output ?? ""} />
      )}
      <div>
        <RunStepsSheet run={run} />
      </div>
    </li>
  );
}

export function RunsList({ agentId, isCron = false }: { agentId: string; isCron?: boolean }) {
  const query = useRunsQuery(agentId);
  const count = query.data?.length;
  // Run com falha no topo não tira o quiz do último concluído: as respostas digitadas continuam lá.
  const latestCompletedId = query.data?.find((run) => run.status === "completed")?.id;

  return (
    <section aria-labelledby={`runs-title-${agentId}`} className="grid gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={`runs-title-${agentId}`} className="text-sm font-medium">
          Runs
        </h3>
        {count !== undefined && (
          <span className="text-sm tabular-nums text-muted-foreground">{count}</span>
        )}
      </div>

      {query.isPending && (
        <div role="status" aria-busy="true" className="grid gap-3 py-3">
          <span className="sr-only">Carregando runs…</span>
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-16 w-full" />
        </div>
      )}

      {query.isError && (
        <Alert variant="destructive" className="mt-2">
          <AlertTitle>
            {query.error instanceof ApiError && query.error.status === 404
              ? "Agente não encontrado."
              : "Não foi possível carregar os runs"}
          </AlertTitle>
          <AlertDescription>
            <p>{query.error.message}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3 text-foreground"
              onClick={() => void query.refetch()}
            >
              <RotateCw aria-hidden="true" />
              Tentar novamente
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {query.isSuccess && query.data.length === 0 && (
        <p className="py-3 text-sm text-muted-foreground">
          {isCron
            ? "Nenhum run ainda. Rode o agente para ver o resultado aqui."
            : "Nenhum run ainda. Faça uma pergunta ao agente."}
        </p>
      )}

      {query.isSuccess && query.data.length > 0 && (
        <ul className="divide-y">
          {query.data.map((run) => (
            <RunItem
              key={run.id}
              run={run}
              isCron={isCron}
              isLatest={run.id === latestCompletedId}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
