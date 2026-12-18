import { Plus, RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { useAgentsQuery } from "../hooks";
import { triggerKindLabel, type Agent } from "../types";
import { AgentApprovalSwitch } from "./agent-approval-switch";
import { AgentStatusSwitch } from "./agent-status-switch";
import { StatusBadge } from "./status-badge";

const COLUMNS =
  "md:grid-cols-[minmax(0,1fr)_8rem_5.75rem_5.5rem_8rem] lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_6.5rem_6rem_9rem]";

type AgentsListProps = {
  query: ReturnType<typeof useAgentsQuery>;
  onSelect: (agent: Agent) => void;
  onCreate: () => void;
};

export function AgentsList({ query, onSelect, onCreate }: AgentsListProps) {
  if (query.isPending) return <ListSkeleton />;

  if (query.isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Não foi possível carregar os agentes</AlertTitle>
        <AlertDescription>
          <p>{query.error.message}</p>
          <Button
            variant="outline"
            size="sm"
            className="mt-3 text-foreground"
            onClick={() => void query.refetch()}
            disabled={query.isRefetching}
          >
            <RotateCw className={cn(query.isRefetching && "animate-spin")} aria-hidden="true" />
            {query.isRefetching ? "Tentando…" : "Tentar novamente"}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (query.data.length === 0) {
    return (
      <div className="flex flex-col items-start gap-4 rounded-lg border border-dashed px-6 py-10">
        <div className="max-w-md">
          <h2 className="font-display text-lg font-semibold text-balance">Nenhum agente criado ainda</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Crie o primeiro para definir as instruções, o modelo e o trigger que o dispara.
          </p>
        </div>
        <Button onClick={onCreate}>
          <Plus aria-hidden="true" />
          Criar agente
        </Button>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border [--switch-col:9.5rem]">
      <div
        aria-hidden="true"
        className={cn(
          "hidden gap-x-3 border-b bg-card px-5 py-2 text-xs text-muted-foreground md:grid md:pr-[calc(1.25rem+var(--switch-col))]",
          COLUMNS,
        )}
      >
        <span>Agente</span>
        <span>Modelo</span>
        <span>Trigger</span>
        <span>Status</span>
        <span>Atualizado em</span>
      </div>
      <ul className="divide-y">
        {query.data.map((agent) => (
          <li key={agent.id} className="flex items-stretch">
            <AgentRow agent={agent} onSelect={onSelect} />
            <div className="flex w-(--switch-col) shrink-0 items-stretch border-l">
              <SwitchCell label="Ativo">
                <AgentStatusSwitch agent={agent} />
              </SwitchCell>
              <SwitchCell label="Aprovação" className="border-l">
                <AgentApprovalSwitch agent={agent} />
              </SwitchCell>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Interruptor com legenda visível: dois interruptores lado a lado não se explicam só pelo nome acessível. */
function SwitchCell({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex flex-1 flex-col items-center justify-center gap-1.5", className)}>
      {children}
      <span aria-hidden="true" className="text-[0.6875rem] leading-none text-muted-foreground">
        {label}
      </span>
    </div>
  );
}

function AgentRow({ agent, onSelect }: { agent: Agent; onSelect: (agent: Agent) => void }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(agent)}
      aria-haspopup="dialog"
      className={cn(
        "grid min-w-0 flex-1 min-h-16 gap-x-3 gap-y-1 border-l-2 px-4 py-3 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/60 sm:px-5 md:items-center",
        COLUMNS,
        agent.status === "active" ? "border-l-primary" : "border-l-transparent",
      )}
    >
      <span className="flex min-w-0 items-start justify-between gap-3 md:block">
        <span className="min-w-0">
          <span className="block truncate font-medium">{agent.name}</span>
          <span
            className={cn(
              "block truncate text-sm",
              agent.description ? "text-muted-foreground" : "text-muted-foreground/70",
            )}
          >
            {agent.description ?? "Sem descrição"}
          </span>
        </span>
        <StatusBadge status={agent.status} className="shrink-0 md:hidden" />
      </span>

      <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5 text-sm text-muted-foreground md:contents">
        <span
          translate="no"
          className="min-w-0 truncate font-mono text-[0.8125rem] text-foreground md:block"
        >
          <span className="sr-only">Modelo: </span>
          {agent.model}
        </span>
        <span className="md:block">
          <span className="sr-only">Trigger: </span>
          {triggerKindLabel(agent.trigger)}
        </span>
        <span className="hidden md:block">
          <span className="sr-only">Status: </span>
          <StatusBadge status={agent.status} />
        </span>
        <span className="tabular-nums md:block">
          <span className="sr-only">Atualizado em: </span>
          {formatDateTime(agent.updatedAt)}
        </span>
      </span>
    </button>
  );
}

function ListSkeleton() {
  return (
    <div role="status" aria-busy="true" className="overflow-hidden rounded-lg border">
      <span className="sr-only">Carregando agentes…</span>
      <div className="divide-y">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="flex items-center justify-between gap-6 px-5 py-4">
            <div className="grid flex-1 gap-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3.5 w-64 max-w-full" />
            </div>
            <Skeleton className="hidden h-4 w-24 md:block" />
            <Skeleton className="h-5 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}
