import { Loader2 } from "lucide-react";
import { useState, type RefObject } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useDeleteAgent } from "../hooks";
import type { Agent } from "../types";

type DeleteAgentDialogProps = {
  agent: Agent;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
  /** Elemento que recebe o foco quando o diálogo fecha sem remover (não há trigger para o Radix usar). */
  returnFocusTo?: RefObject<HTMLElement | null>;
};

export function DeleteAgentDialog({
  agent,
  open,
  onOpenChange,
  onDeleted,
  returnFocusTo,
}: DeleteAgentDialogProps) {
  const deleteAgent = useDeleteAgent();
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setError(null);
    try {
      await deleteAgent.mutateAsync(agent.id);
      toast.success("Agente removido.");
      onOpenChange(false);
      onDeleted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível remover o agente.");
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (deleteAgent.isPending) return;
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          if (returnFocusTo?.current) {
            event.preventDefault();
            returnFocusTo.current.focus();
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Remover “{agent.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            O agente e a configuração dele serão apagados. Essa ação não pode ser desfeita.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleteAgent.isPending}>Cancelar</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={() => void confirm()}
            disabled={deleteAgent.isPending}
          >
            {deleteAgent.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {deleteAgent.isPending ? "Removendo…" : "Remover agente"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
