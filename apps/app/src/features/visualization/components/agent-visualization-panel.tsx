import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { STATUS_LABEL, triggerKindLabel, triggerTarget } from "@/features/agents/types";
import { labelOf, RUN_ORIGIN_LABEL, RUN_STATUS_LABEL, stopReasonLabel } from "@/features/runs/types";
import { formatDateTime, formatDuration } from "@/lib/format";
import { navigate } from "@/lib/router";
import type { SceneAgent } from "../reducer";
import { StateBadge } from "./state-badge";

type AgentVisualizationPanelProps = {
  agent: SceneAgent | null;
  open: boolean;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
};

/** Deep-link da tela de Agentes que abre o detalhe do agente (spec 0018, R14). */
export function agentDetailsHref(id: string): string {
  return `/?agentId=${encodeURIComponent(id)}`;
}

/** Painel somente leitura do agente selecionado na cena (R13). Atualiza ao vivo com a telemetria. */
export function AgentVisualizationPanel({ agent, open, onClose, onCloseAutoFocus }: AgentVisualizationPanelProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        {agent !== null && (
          <>
            <SheetHeader>
              <SheetTitle className="font-display text-xl">{agent.name}</SheetTitle>
              <SheetDescription>{agent.description ?? "Sem descrição."}</SheetDescription>
            </SheetHeader>

            <div className="grid gap-5 px-4">
              <section aria-label="Agora" className="rounded-lg border bg-secondary/40 p-3">
                <StateBadge state={agent.state} className="text-sm" />
                <p className="mt-2 text-xs font-medium text-muted-foreground">Raciocínio atual</p>
                <p aria-live="polite" className="mt-0.5 text-sm whitespace-pre-wrap">
                  {agent.lastReasoning ?? "—"}
                </p>
              </section>

              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <Field label="Status">{STATUS_LABEL[agent.status]}</Field>
                <Field label="Modelo">
                  <span className="font-mono">{agent.model}</span>
                </Field>
                <Field label="Trigger">
                  {triggerKindLabel(agent.trigger)}
                  {triggerTarget(agent.trigger) !== null && (
                    <span className="block font-mono text-xs break-all text-muted-foreground">
                      {triggerTarget(agent.trigger)}
                    </span>
                  )}
                </Field>
                <Field label="Tools">
                  {agent.allowedTools.length === 0 ? (
                    "Nenhuma"
                  ) : (
                    <ul className="flex flex-wrap gap-1">
                      {agent.allowedTools.map((tool) => (
                        <li key={tool} className="rounded bg-secondary px-1.5 py-0.5 font-mono text-xs">
                          {tool}
                        </li>
                      ))}
                    </ul>
                  )}
                </Field>
              </dl>

              <section aria-labelledby="ultimo-run">
                <h3 id="ultimo-run" className="font-display text-sm font-semibold">
                  Último run
                </h3>
                {agent.lastRun === null ? (
                  <p className="mt-1 text-sm text-muted-foreground">Este agente ainda não rodou.</p>
                ) : (
                  <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                    <Field label="Status">{labelOf(RUN_STATUS_LABEL, agent.lastRun.status)}</Field>
                    <Field label="Início">{formatDateTime(agent.lastRun.startedAt)}</Field>
                    <Field label="Duração">
                      <span className="tabular-nums">{formatDuration(agent.lastRun.durationMs)}</span>
                    </Field>
                    <Field label="Parada">{stopReasonLabel(agent.lastRun.stopReason)}</Field>
                    <Field label="Origem">{labelOf(RUN_ORIGIN_LABEL, agent.lastRun.origin)}</Field>
                  </dl>
                )}
              </section>
            </div>

            <SheetFooter>
              <Button onClick={() => navigate(agentDetailsHref(agent.id))}>
                <ExternalLink aria-hidden="true" />
                Abrir detalhes do agente
              </Button>
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}
