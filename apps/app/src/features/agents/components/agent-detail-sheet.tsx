import { Pencil, RotateCw, Trash2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import { formatTemperature } from "../form";
import { useAgentQuery, useAgentsQuery } from "../hooks";
import {
  EXECUTION_MODE_LABEL,
  approvalNoEffectReason,
  REQUIRES_APPROVAL_LABEL,
  triggerKindLabel,
  triggerTarget,
  type Agent,
} from "../types";
import { RunAgentCard } from "@/features/runs/components/run-agent-card";
import { RunsList } from "@/features/runs/components/runs-list";
import { AgentApprovalSwitch } from "./agent-approval-switch";
import { AgentStatusSwitch } from "./agent-status-switch";
import { DeleteAgentDialog } from "./delete-agent-dialog";
import { StatusBadge } from "./status-badge";

type AgentDetailSheetProps = {
  open: boolean;
  agentId: string | null;
  onClose: () => void;
  onEdit: (agent: Agent) => void;
  onDeleted: () => void;
  onCloseAutoFocus?: (event: Event) => void;
};

export function AgentDetailSheet({
  open,
  agentId,
  onClose,
  onEdit,
  onDeleted,
  onCloseAutoFocus,
}: AgentDetailSheetProps) {
  const query = useAgentQuery(open ? agentId : null);
  const agentsQuery = useAgentsQuery();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const removeButtonRef = useRef<HTMLButtonElement>(null);

  // Mantém o último agente carregado para o conteúdo não sumir durante a animação de saída.
  const [lastAgent, setLastAgent] = useState<Agent | undefined>();
  if (query.data !== undefined && query.data !== lastAgent) setLastAgent(query.data);
  // 404 vence o cache: o agente foi removido por outra pessoa, mesmo que ainda haja dados antigos.
  const notFound = open && query.error instanceof ApiError && query.error.status === 404;
  const agent = notFound ? undefined : open ? query.data : lastAgent;

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-xl" onCloseAutoFocus={onCloseAutoFocus}>
        {agent ? (
          <>
            <SheetHeader className="border-b pr-14">
              <SheetTitle className="text-xl wrap-anywhere">{agent.name}</SheetTitle>
              <SheetDescription className="sr-only">
                Detalhes e configuração do agente
              </SheetDescription>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <div className="flex items-center gap-3">
                  <StatusBadge status={agent.status} />
                  <AgentStatusSwitch agent={agent} />
                </div>
                <div className="flex items-center gap-3">
                  <span aria-hidden="true" className="text-sm text-muted-foreground">
                    {REQUIRES_APPROVAL_LABEL}
                  </span>
                  <AgentApprovalSwitch agent={agent} />
                </div>
              </div>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-5">
              <div className="grid gap-8">
                <section aria-labelledby="run-agent-title" className="grid gap-3">
                  <h3 id="run-agent-title" className="text-sm font-medium">
                    Rodar agente
                  </h3>
                  <RunAgentCard key={agent.id} agent={agent} />
                </section>
                <RunsList
                  key={agent.id}
                  agentId={agent.id}
                  isCron={agent.trigger?.type === "cron"}
                />
                <section aria-labelledby="agent-config-title" className="grid gap-3 border-t pt-6">
                  <h3 id="agent-config-title" className="text-sm font-medium">
                    Configuração
                  </h3>
                  <AgentDetails agent={agent} />
                </section>
              </div>
            </div>
            <SheetFooter className="flex-row justify-end border-t">
              <Button variant="outline" onClick={() => onEdit(agent)}>
                <Pencil aria-hidden="true" />
                Editar
              </Button>
              <Button
                ref={removeButtonRef}
                variant="outline"
                className="border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 aria-hidden="true" />
                Remover
              </Button>
            </SheetFooter>
            <DeleteAgentDialog
              agent={agent}
              open={confirmDelete}
              onOpenChange={setConfirmDelete}
              onDeleted={onDeleted}
              returnFocusTo={removeButtonRef}
            />
          </>
        ) : (
          <>
            <SheetHeader className="border-b pr-14">
              <SheetTitle className="text-xl">
                {notFound ? "Agente não encontrado" : "Detalhes do agente"}
              </SheetTitle>
              <SheetDescription className="sr-only">
                Detalhes e configuração do agente
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-5">
              {query.isError ? (
                <Alert variant="destructive">
                  <AlertTitle>
                    {notFound ? "Agente não encontrado." : "Não foi possível carregar o agente"}
                  </AlertTitle>
                  <AlertDescription>
                    <p>
                      {notFound
                        ? "Ele pode ter sido removido por outra pessoa. Atualize a lista para ver o que existe agora."
                        : query.error.message}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-3 text-foreground"
                      onClick={() => {
                        if (notFound) {
                          void agentsQuery.refetch();
                          onClose();
                        } else {
                          void query.refetch();
                        }
                      }}
                    >
                      <RotateCw aria-hidden="true" />
                      {notFound ? "Atualizar lista" : "Tentar novamente"}
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : (
                <div role="status" aria-busy="true" className="grid gap-4">
                  <span className="sr-only">Carregando agente…</span>
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-20 w-full" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function AgentDetails({ agent }: { agent: Agent }) {
  const target = triggerTarget(agent.trigger);

  return (
    <dl className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <DetailItem label="Descrição">
        {agent.description ?? <span className="text-muted-foreground">Sem descrição</span>}
      </DetailItem>
      <DetailItem label="Instruções">
        <p className="rounded-md border bg-card px-3 py-2.5 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
          {agent.instructions}
        </p>
      </DetailItem>
      <DetailItem label="Modelo">
        <span translate="no" className="font-mono text-[0.8125rem]">
          {agent.model}
        </span>
      </DetailItem>
      <DetailItem label="Temperatura">
        <span translate="no" className="font-mono text-[0.8125rem]">
          {formatTemperature(agent.temperature)}
        </span>
      </DetailItem>
      <DetailItem label="Modo de execução">{EXECUTION_MODE_LABEL[agent.executionMode]}</DetailItem>
      <DetailItem label={REQUIRES_APPROVAL_LABEL}>
        {agent.requiresApproval ? (
          <>
            <span>Sim: nenhuma tool executa sem a sua aprovação</span>
            {approvalNoEffectReason(agent) && (
              <span className="mt-1 block text-muted-foreground">
                <span className="font-medium text-foreground">Sem efeito por enquanto.</span>{" "}
                {approvalNoEffectReason(agent)}
              </span>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">Não</span>
        )}
      </DetailItem>
      <DetailItem label="Tools permitidas">
        {agent.allowedTools.length === 0 ? (
          <span className="text-muted-foreground">Nenhuma</span>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {agent.allowedTools.map((tool) => (
              <li
                key={tool}
                translate="no"
                className="rounded-md border bg-card px-2 py-1 font-mono text-[0.8125rem]"
              >
                {tool}
              </li>
            ))}
          </ul>
        )}
      </DetailItem>
      {agent.trigger?.type === "cron" && (
        <DetailItem label="Prompt padrão">
          <p className="rounded-md border bg-card px-3 py-2.5 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
            {agent.defaultPrompt ?? (
              <span className="text-muted-foreground">Não cadastrado. Edite o agente.</span>
            )}
          </p>
        </DetailItem>
      )}
      <DetailItem label="Trigger">
        <span>{triggerKindLabel(agent.trigger)}</span>
        {agent.trigger?.type === "agent" && (
          <TargetAgentName agentId={agent.trigger.config.agentId} />
        )}
        {target && (
          <span
            translate="no"
            className="mt-0.5 block font-mono text-[0.8125rem] break-all text-muted-foreground"
          >
            {target}
          </span>
        )}
      </DetailItem>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 border-t pt-5 sm:grid-cols-2">
        <DetailItem label="Criado em">
          <span className="tabular-nums">{formatDateTime(agent.createdAt)}</span>
        </DetailItem>
        <DetailItem label="Atualizado em">
          <span className="tabular-nums">{formatDateTime(agent.updatedAt)}</span>
        </DetailItem>
        <DetailItem label="ID" className="sm:col-span-2">
          <span
            translate="no"
            className="font-mono text-[0.8125rem] break-all text-muted-foreground"
          >
            {agent.id}
          </span>
        </DetailItem>
      </div>
    </dl>
  );
}

/** Nome do agente que roda ao fim do run; "Agente indisponível" se foi removido ou desativado. */
function TargetAgentName({ agentId }: { agentId: string }) {
  const query = useAgentsQuery();
  if (!query.isSuccess) return null;
  const target = query.data.find((item) => item.id === agentId && item.status === "active");
  return (
    <span className="mt-0.5 block text-sm text-muted-foreground">
      {target ? `→ ${target.name}` : "→ Agente indisponível"}
    </span>
  );
}

function DetailItem({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <dt className="mb-1 text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm wrap-anywhere">{children}</dd>
    </div>
  );
}
