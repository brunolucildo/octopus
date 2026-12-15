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
import { useDeleteSource } from "../hooks";
import type { Source } from "../types";

type DeleteSourceDialogProps = {
  source: Source | null;
  onOpenChange: (open: boolean) => void;
  /** Quem recebe o foco quando o diálogo fecha sem remover (não há trigger para o Radix usar). */
  returnFocusTo?: RefObject<HTMLElement | null>;
};

export function DeleteSourceDialog({
  source,
  onOpenChange,
  returnFocusTo,
}: DeleteSourceDialogProps) {
  const remove = useDeleteSource();
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (source === null) return;
    setError(null);
    try {
      await remove.mutateAsync(source.id);
      toast.success("Fonte removida.");
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível remover a fonte.");
    }
  }

  return (
    <AlertDialog
      open={source !== null}
      onOpenChange={(next) => {
        if (remove.isPending) return;
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          if (returnFocusTo?.current?.isConnected) {
            event.preventDefault();
            returnFocusTo.current.focus();
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Remover “{source?.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            A fonte e todos os seus trechos saem da base de conhecimento, e os agentes deixam de
            encontrá-los. Essa ação não pode ser desfeita.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>Cancelar</AlertDialogCancel>
          <Button variant="destructive" onClick={() => void confirm()} disabled={remove.isPending}>
            {remove.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {remove.isPending ? "Removendo…" : "Remover fonte"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
