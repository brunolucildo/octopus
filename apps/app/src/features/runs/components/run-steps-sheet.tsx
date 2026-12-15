import { ClipboardCheck, ListOrdered, RotateCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { formatDateTime, formatDuration } from "@/lib/format";
import { useRunDetailQuery } from "../hooks";
import { GUARDRAIL_RULE_LABEL, labelOf } from "../types";
import { blockingEvent, iterationsLabel, stopReasonLabel, usageLabel, type Run } from "../types";
import { RunApprovalSection } from "./run-approval-panel";
import { GuardrailEvents, OutcomeBadge, RunStatusBadge, RunText } from "./run-parts";
import { RunStepItem } from "./run-step-item";

function labelOfRule(rule: string): string {
  return labelOf(GUARDRAIL_RULE_LABEL, rule);
}

/** Com segundos, para o nome acessível do botão distinguir runs do mesmo minuto. */
const triggerDateFormatter = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "medium",
});

function SummaryItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="mb-1 text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm wrap-anywhere">{children}</dd>
    </div>
  );
}

/** Cabeçalho montado com o resumo que a lista já tem: aparece antes de o detalhe chegar. */
function RunStepsHeader({ run }: { run: Run }) {
  return (
    <div className="grid gap-4">
      <RunText label="Objetivo" text={run.goal} />
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <SummaryItem label="Status">
          {/* Anuncia a decisão (aprovado/rejeitado) quando o painel de revisão some. */}
          <span aria-live="polite">
            <RunStatusBadge status={run.status} />
          </span>
        </SummaryItem>
        <SummaryItem label="Motivo de parada">{stopReasonLabel(run.stopReason)}</SummaryItem>
        <SummaryItem label="Iterações">{iterationsLabel(run.iterations)}</SummaryItem>
        <SummaryItem label="Duração">
          <span className="tabular-nums">{formatDuration(run.durationMs)}</span>
        </SummaryItem>
        <SummaryItem label="Tokens">
          <span className="tabular-nums">{usageLabel(run.usageTotal)}</span>
        </SummaryItem>
      </dl>
      {run.stopReason === "guardrail_blocked" && (
        <div>
          <OutcomeBadge
            tone="error"
            label={`Bloqueado por guardrail${blockingEvent(run.guardrailEvents) ? `: ${labelOfRule(blockingEvent(run.guardrailEvents)?.rule ?? "")}` : ""}`}
          />
        </div>
      )}
      {run.status === "failed" && (
        <RunText label="Erro" text={run.error ?? "Falha sem detalhes."} tone="error" />
      )}
      <GuardrailEvents events={run.guardrailEvents} />
    </div>
  );
}

/** Só monta (e busca) com o painel aberto e o run tendo passos. */
function RunStepsList({ run }: { run: Run }) {
  const query = useRunDetailQuery(run.agentId, run.id);

  if (query.isPending) {
    return (
      <div role="status" aria-busy="true" className="grid gap-3">
        <span className="sr-only">Carregando passos…</span>
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (query.isError) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    return (
      <Alert variant="destructive">
        <AlertTitle>
          {notFound ? "Run não encontrado." : "Não foi possível carregar os passos"}
        </AlertTitle>
        <AlertDescription>
          {!notFound && <p>{query.error.message}</p>}
          {notFound ? (
            <SheetClose asChild>
              <Button variant="outline" className="mt-3 text-foreground">
                Fechar
              </Button>
            </SheetClose>
          ) : (
            <Button
              variant="outline"
              className="mt-3 text-foreground"
              onClick={() => void query.refetch()}
            >
              <RotateCw aria-hidden="true" />
              Tentar novamente
            </Button>
          )}
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <section aria-labelledby={`run-steps-title-${run.id}`} className="grid gap-1">
      <h3 id={`run-steps-title-${run.id}`} className="text-sm font-medium">
        Passos
      </h3>
      <ol className="divide-y">
        {query.data.steps.map((step) => (
          <RunStepItem key={step.iteration} step={step} />
        ))}
      </ol>
    </section>
  );
}

/**
 * Botão "Ver passos" + painel lateral com o passo a passo do loop do run (spec 0009). Run
 * aguardando aprovação vira "Revisar" e o painel abre com a revisão no topo (spec 0013).
 */
export function RunStepsSheet({ run }: { run: Run }) {
  const pending = run.status === "awaiting_approval";
  const when = formatDateTime(run.startedAt, triggerDateFormatter);

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          variant={pending ? "default" : "outline"}
          aria-label={pending ? `Revisar o run de ${when}` : `Ver passos do run de ${when}`}
        >
          {pending ? <ClipboardCheck aria-hidden="true" /> : <ListOrdered aria-hidden="true" />}
          {pending ? "Revisar" : "Ver passos"}
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-xl">
        <SheetHeader className="border-b pr-14">
          <SheetTitle className="text-xl">Passos do run</SheetTitle>
          <SheetDescription>
            {formatDateTime(run.startedAt)} ·{" "}
            <span translate="no" className="font-mono text-[0.8125rem]">
              {run.model}
            </span>
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-5">
          <div className="grid gap-8">
            <RunStepsHeader run={run} />
            {pending && <RunApprovalSection run={run} />}
            {run.iterations === 0 ? (
              <p className="text-sm text-muted-foreground">Sem passos registrados para este run.</p>
            ) : (
              <RunStepsList run={run} />
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
