import { Badge } from "@/components/ui/badge";
import { formatDateTime, formatDuration } from "@/lib/format";
import {
  APPROVAL_STATUS_LABEL,
  DECISION_SOURCE_LABEL,
  STEP_DECISION_LABEL,
  labelOf,
  transitionPath,
  usageLabel,
  type RunApproval,
  type RunObservation,
  type RunStep,
  type RunToolCall,
} from "../types";
import { OutcomeBadge, RunText } from "./run-parts";

function ObservationView({ observation }: { observation: RunObservation }) {
  return (
    <div className="grid gap-2">
      <div>
        <OutcomeBadge
          tone={observation.ok ? "ok" : "error"}
          label={observation.ok ? "Sucesso" : "Erro"}
        />
      </div>
      <RunText
        label={observation.ok ? "Resultado" : "Mensagem de erro"}
        text={observation.content}
        tone={observation.ok ? undefined : "error"}
        literal
      />
    </div>
  );
}

function ToolName({ toolId }: { toolId: string }) {
  return (
    <p className="flex items-baseline gap-2 text-sm">
      <span className="text-muted-foreground">Tool</span>
      <span translate="no" className="font-mono text-[0.8125rem] wrap-anywhere">
        {toolId}
      </span>
    </p>
  );
}

function ToolCallView({
  call,
  observation,
  approval,
}: {
  call: RunToolCall;
  observation: RunObservation | undefined;
  approval: RunApproval | null;
}) {
  return (
    <div className="grid gap-3 rounded-md border p-3">
      <ToolName toolId={call.toolId} />
      <RunText label="Entrada" text={call.input} literal />
      {observation ? (
        <ObservationView observation={observation} />
      ) : (
        <p className="text-sm text-muted-foreground">{noResultText(approval)}</p>
      )}
    </div>
  );
}

/** Sem observação: ainda não executou (pendente) ou não vai executar (decisão negativa). */
function noResultText(approval: RunApproval | null): string {
  if (approval === null || approval.status === "approved") return "Sem resultado registrado";
  if (approval.status === "pending") return "Aguardando aprovação: ainda não executou.";
  return "Não executada: a aprovação não foi concedida.";
}

function ApprovalView({ approval }: { approval: RunApproval }) {
  const tone =
    approval.status === "approved" ? "ok" : approval.status === "pending" ? "pending" : "error";
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="text-muted-foreground">Aprovação</span>
        <OutcomeBadge tone={tone} label={APPROVAL_STATUS_LABEL[approval.status]} />
        <span className="tabular-nums text-muted-foreground">
          {approval.decidedAt !== null
            ? `Decidida em ${formatDateTime(approval.decidedAt)}`
            : `Pedida em ${formatDateTime(approval.requestedAt)}`}
        </span>
      </div>
      {approval.reason !== null && approval.reason !== "" && (
        <RunText label="Motivo" text={approval.reason} literal />
      )}
    </div>
  );
}

/** Uma iteração do loop: decisão, texto do modelo, tools com seus resultados e transições. */
export function RunStepItem({ step }: { step: RunStep }) {
  const observationByCall = new Map(
    step.observations.map((observation) => [observation.toolCallId, observation]),
  );
  const callIds = new Set(step.toolCalls.map((call) => call.id));
  // Observação sem chamada correspondente (ex.: excedente do limite de tools por iteração).
  const orphans = step.observations.filter((observation) => !callIds.has(observation.toolCallId));
  const path = transitionPath(step.transitions);

  return (
    <li className="grid gap-3 py-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h4 className="text-sm font-medium">Iteração {step.iteration}</h4>
        <span className="text-sm">{labelOf(STEP_DECISION_LABEL, step.decision)}</span>
        {DECISION_SOURCE_LABEL[step.decisionSource] !== null && (
          <Badge variant="secondary">{DECISION_SOURCE_LABEL[step.decisionSource]}</Badge>
        )}
        <span className="ml-auto text-sm tabular-nums text-muted-foreground">
          {usageLabel(step.usage) !== "—" && `${usageLabel(step.usage)} · `}
          {formatDuration(step.durationMs)}
        </span>
      </div>
      {step.thought !== null && step.thought !== "" && (
        <RunText label="Texto do modelo" text={step.thought} />
      )}
      {step.approval !== null && <ApprovalView approval={step.approval} />}
      {step.toolCalls.map((call) => (
        <ToolCallView
          key={call.id}
          call={call}
          observation={observationByCall.get(call.id)}
          approval={step.approval}
        />
      ))}
      {orphans.map((observation, index) => (
        <div
          key={`${observation.toolCallId}-${index}`}
          className="grid gap-3 rounded-md border p-3"
        >
          <ToolName toolId={observation.toolId} />
          <ObservationView observation={observation} />
        </div>
      ))}
      {path.length > 0 && (
        <p className="text-xs text-muted-foreground">
          <span className="font-medium">Transições:</span> {path.join(" → ")}
        </p>
      )}
    </li>
  );
}
