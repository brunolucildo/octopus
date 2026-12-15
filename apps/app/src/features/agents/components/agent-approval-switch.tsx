import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { useSetAgentApproval } from "../hooks";
import type { Agent } from "../types";

type AgentApprovalSwitchProps = {
  agent: Pick<Agent, "id" | "name" | "requiresApproval">;
  className?: string;
};

/** Interruptor "Exigir aprovação": salva na hora, sem passar pela edição. Vale para os próximos runs. */
export function AgentApprovalSwitch({ agent, className }: AgentApprovalSwitchProps) {
  const setApproval = useSetAgentApproval();

  return (
    <Switch
      checked={agent.requiresApproval}
      disabled={setApproval.isPending}
      aria-label={`Agente ${agent.name} exige aprovação`}
      className={className}
      onCheckedChange={(checked) =>
        setApproval.mutate(
          { id: agent.id, requiresApproval: checked },
          {
            onError: (error) =>
              toast.error(
                `Não foi possível ${checked ? "exigir" : "dispensar"} a aprovação do agente. ${error.message}`,
              ),
          },
        )
      }
    />
  );
}
