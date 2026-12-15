import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { useSetAgentStatus } from "../hooks";
import type { Agent } from "../types";

type AgentStatusSwitchProps = {
  agent: Pick<Agent, "id" | "name" | "status">;
  className?: string;
};

/** Interruptor ativo/inativo: salva na hora, sem passar pela edição. */
export function AgentStatusSwitch({ agent, className }: AgentStatusSwitchProps) {
  const setStatus = useSetAgentStatus();
  const active = agent.status === "active";

  return (
    <Switch
      checked={active}
      disabled={setStatus.isPending}
      aria-label={`Agente ${agent.name} ativo`}
      className={className}
      onCheckedChange={(checked) =>
        setStatus.mutate(
          { id: agent.id, status: checked ? "active" : "inactive" },
          {
            onError: (error) =>
              toast.error(
                `Não foi possível ${checked ? "ativar" : "desativar"} o agente. ${error.message}`,
              ),
          },
        )
      }
    />
  );
}
