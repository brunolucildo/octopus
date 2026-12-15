import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useAgentsQuery } from "../hooks";

type TargetAgentFieldProps = {
  id: string;
  /** Agente em edição (não pode ser o próprio destino); `null` na criação. */
  currentAgentId: string | null;
  value: string;
  onChange: (agentId: string) => void;
  disabled: boolean;
  error: string | undefined;
  describedBy: string | undefined;
};

/** Dropdown com os agentes ativos que podem rodar ao fim de cada run deste agente. */
export function TargetAgentField({
  id,
  currentAgentId,
  value,
  onChange,
  disabled,
  error,
  describedBy,
}: TargetAgentFieldProps) {
  const query = useAgentsQuery();
  const agents = query.data ?? [];
  const options = agents.filter(
    (agent) => agent.status === "active" && agent.id !== currentAgentId,
  );
  // Destino já salvo que sumiu, foi desativado ou virou o próprio agente: aparece como indisponível até ser trocado.
  const savedUnavailable =
    query.isSuccess && value !== "" && !options.some((agent) => agent.id === value);

  if (query.isPending) {
    return (
      <div role="status" aria-busy="true" className="grid gap-2">
        <span className="sr-only">Carregando agentes...</span>
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 px-3 py-2 text-sm">
        <span role="alert">Não foi possível carregar os agentes.</span>
        <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
          <RotateCw aria-hidden="true" />
          Tentar novamente
        </Button>
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      <select
        id={id}
        name="targetAgentId"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy}
        className={cn(
          "h-10 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs outline-none md:text-sm dark:bg-input/30",
          "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
          "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
          "disabled:cursor-not-allowed disabled:opacity-50",
        )}
      >
        <option value="">Selecione um agente</option>
        {savedUnavailable && <option value={value}>Agente indisponível</option>}
        {options.map((agent) => (
          <option key={agent.id} value={agent.id}>
            {agent.name}
          </option>
        ))}
      </select>
      {options.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nenhum outro agente ativo. Ative ou crie outro agente.
        </p>
      )}
    </div>
  );
}
