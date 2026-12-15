import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { STATUS_LABEL, type AgentStatus } from "../types";

/** Status por ponto + texto: o estado nunca depende só da cor. */
export function StatusBadge({ status, className }: { status: AgentStatus; className?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn("gap-1.5 px-2 py-0.5 font-normal text-foreground", className)}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-2 rounded-full",
          status === "active" ? "bg-primary" : "border border-muted-foreground bg-transparent",
        )}
      />
      {STATUS_LABEL[status]}
    </Badge>
  );
}
