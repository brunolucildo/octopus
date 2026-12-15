import { Check, LoaderCircle, X } from "lucide-react";
import { useId, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToolsQuery } from "@/features/tools/hooks";
import type { Tool } from "@/features/tools/types";
import { ApiError } from "@/lib/api-client";
import { useApproveRun, useRejectRun, useRunDetailQuery } from "../hooks";
import { APPROVAL_REASON_MAX_LENGTH, type Run, type RunStep } from "../types";
import { RunText } from "./run-parts";

/** Mensagem do erro ao decidir: a API responde 404/409 com texto pronto; o resto vira texto do client. */
function decisionErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.status === 404 ? "Run não encontrado. Ele pode ter sido removido." : error.message;
  }
  return "Não foi possível registrar a decisão. Tente novamente.";
}

function ProposedTool({
  call,
  tool,
}: {
  call: RunStep["toolCalls"][number];
  tool: Tool | undefined;
}) {
  return (
    <li className="grid gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-sm text-muted-foreground">Tool</span>
        <span translate="no" className="font-mono text-[0.8125rem] wrap-anywhere">
          {call.toolId}
        </span>
        {tool?.sensitive && <Badge variant="destructive">Sensível</Badge>}
      </div>
      {tool && <p className="text-sm text-muted-foreground">{tool.description}</p>}
      <RunText label="Entrada proposta" text={call.input} literal />
    </li>
  );
}

/**
 * Painel de revisão (spec 0013): mostra exatamente o que o modelo pediu para executar e deixa
 * a pessoa aprovar (a API executa só isso) ou rejeitar (o run termina como falho). Nada roda
 * antes da decisão.
 */
export function RunApprovalPanel({ run, step }: { run: Run; step: RunStep }) {
  const reasonId = useId();
  const reasonHintId = `${reasonId}-hint`;
  const errorId = `${reasonId}-error`;
  const tools = useToolsQuery();
  const approve = useApproveRun(run.agentId, run.id);
  const reject = useRejectRun(run.agentId, run.id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [reasonError, setReasonError] = useState<string | undefined>();
  const isDeciding = approve.isPending || reject.isPending;
  const toolById = new Map((tools.data ?? []).map((tool) => [tool.id, tool]));
  const count = step.toolCalls.length;

  function handleApprove() {
    if (isDeciding) return;
    setError(undefined);
    approve.mutate(undefined, { onError: (failure) => setError(decisionErrorMessage(failure)) });
  }

  function handleReject() {
    if (isDeciding) return;
    const trimmed = reason.trim();
    if (trimmed.length > APPROVAL_REASON_MAX_LENGTH) {
      setReasonError(`O motivo deve ter no máximo ${APPROVAL_REASON_MAX_LENGTH} caracteres.`);
      return;
    }
    setReasonError(undefined);
    setError(undefined);
    reject.mutate(trimmed === "" ? undefined : trimmed, {
      onError: (failure) => setError(decisionErrorMessage(failure)),
    });
  }

  const describedBy = [reasonError ? errorId : null, reasonHintId].filter(Boolean).join(" ");

  return (
    <section
      aria-labelledby={`${reasonId}-title`}
      className="grid gap-4 rounded-lg border border-primary/40 bg-card p-4"
    >
      <div className="grid gap-1">
        <h3 id={`${reasonId}-title`} className="text-sm font-medium">
          Revisão pendente
        </h3>
        <p className="text-sm text-muted-foreground">
          {count === 1
            ? "O agente quer executar 1 tool."
            : `O agente quer executar ${count} tools.`}{" "}
          Nada foi executado. Ao aprovar, só o que está abaixo roda.
        </p>
      </div>

      <ul className="grid gap-3">
        {step.toolCalls.map((call) => (
          <ProposedTool key={call.id} call={call} tool={toolById.get(call.toolId)} />
        ))}
      </ul>

      <div className="grid gap-1.5">
        <Label htmlFor={reasonId}>
          Motivo da rejeição <span className="font-normal text-muted-foreground">(opcional)</span>
        </Label>
        <Textarea
          id={reasonId}
          name="reason"
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
            if (reasonError) setReasonError(undefined);
          }}
          rows={2}
          autoComplete="off"
          disabled={isDeciding}
          aria-invalid={reasonError !== undefined}
          aria-describedby={describedBy}
        />
        {reasonError && (
          <p id={errorId} className="text-sm text-destructive">
            {reasonError}
          </p>
        )}
        <p id={reasonHintId} className="text-xs text-muted-foreground">
          Fica registrado no run. Só vale se você rejeitar.
        </p>
      </div>

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertTitle>Não foi possível registrar a decisão</AlertTitle>
          <AlertDescription>
            <p>{error}</p>
          </AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={handleApprove} disabled={isDeciding}>
          {approve.isPending ? (
            <LoaderCircle aria-hidden="true" className="animate-spin" />
          ) : (
            <Check aria-hidden="true" />
          )}
          {approve.isPending ? "Executando…" : "Aprovar e executar"}
        </Button>
        <Button type="button" variant="outline" onClick={handleReject} disabled={isDeciding}>
          {reject.isPending ? (
            <LoaderCircle aria-hidden="true" className="animate-spin" />
          ) : (
            <X aria-hidden="true" />
          )}
          {reject.isPending ? "Rejeitando…" : "Rejeitar"}
        </Button>
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          {approve.isPending ? "Executando o que foi aprovado…" : ""}
        </p>
      </div>
    </section>
  );
}

/** Busca o detalhe e, se houver passo pendente, mostra o painel; senão não renderiza nada. */
export function RunApprovalSection({ run }: { run: Run }) {
  const query = useRunDetailQuery(run.agentId, run.id);
  const step = [...(query.data?.steps ?? [])]
    .reverse()
    .find((item) => item.approval?.status === "pending");
  if (!step) return null;
  // Remonta a cada nova pausa: motivo e erro do pedido anterior não valem para o seguinte.
  return <RunApprovalPanel key={step.iteration} run={run} step={step} />;
}
