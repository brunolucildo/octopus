import { cn } from "@/lib/utils";
import { VISUALIZATION_STATE_LABEL, type VisualizationState } from "../types";

/** Mesmo token da cena para o ponto; o texto sempre acompanha (estado nunca só por cor). */
const DOT_CLASS: Record<VisualizationState, string> = {
  inactive: "bg-muted-foreground",
  idle: "bg-foreground",
  running: "bg-primary motion-safe:animate-pulse",
  awaiting_approval: "bg-warning",
  completed: "bg-success",
  failed: "bg-destructive",
};

export function StateBadge({ state, className }: { state: VisualizationState; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", className)}>
      <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", DOT_CLASS[state])} />
      {VISUALIZATION_STATE_LABEL[state]}
    </span>
  );
}
