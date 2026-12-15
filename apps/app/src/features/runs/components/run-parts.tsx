import { Markdown } from "@/components/markdown";
import { cn } from "@/lib/utils";
import {
  GUARDRAIL_ACTION_LABEL,
  GUARDRAIL_PHASE_LABEL,
  GUARDRAIL_RULE_LABEL,
  RUN_STATUS_LABEL,
  labelOf,
  type GuardrailEvent,
  type RunStatus,
} from "../types";

export type OutcomeTone = "ok" | "error" | "pending";

const TONE_DOT: Record<OutcomeTone, string> = {
  ok: "bg-primary",
  error: "bg-destructive",
  // Ponto vazado: "pendente" não é sucesso nem erro e se distingue pela forma, não só pela cor.
  pending: "border-2 border-foreground/60 bg-transparent",
};

/** Ponto + texto: o estado nunca depende só da cor (DESIGN.md). */
export function OutcomeBadge({ tone, label }: { tone: OutcomeTone; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs">
      <span aria-hidden="true" className={cn("size-2 rounded-full", TONE_DOT[tone])} />
      {label}
    </span>
  );
}

const STATUS_TONE: Record<RunStatus, OutcomeTone> = {
  completed: "ok",
  failed: "error",
  awaiting_approval: "pending",
};

export function RunStatusBadge({ status }: { status: RunStatus }) {
  return <OutcomeBadge tone={STATUS_TONE[status]} label={RUN_STATUS_LABEL[status]} />;
}

/**
 * Texto de entrada/saída: quebra em qualquer ponto e rola por teclado quando é longo. Entrada,
 * saída e texto do modelo são renderizados como markdown (conteúdo não confiável: sem HTML cru,
 * sem imagens). `literal` marca dado literal (entrada de tool, resultado) e `tone="error"`
 * mensagens de erro: ambos ficam como texto puro, em mono quando literal e sem tradução automática.
 */
export function RunText({
  label,
  text,
  tone,
  literal = false,
}: {
  label: string;
  text: string;
  tone?: "error";
  literal?: boolean;
}) {
  const asMarkdown = !literal && tone !== "error";
  return (
    <div className="grid min-w-0 gap-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div
        tabIndex={0}
        aria-label={label}
        translate={literal ? "no" : undefined}
        className={cn(
          "max-h-56 overflow-y-auto overscroll-contain rounded-md border bg-card px-3 py-2 text-sm leading-relaxed wrap-anywhere focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
          !asMarkdown && "whitespace-pre-wrap",
          literal && "font-mono text-[0.8125rem]",
          tone === "error" && "border-destructive/50 text-destructive",
        )}
      >
        {asMarkdown ? <Markdown>{text}</Markdown> : text}
      </div>
    </div>
  );
}

/** Eventos de guardrail do run: fase, regra e ação, nunca o conteúdo (spec 0014). */
export function GuardrailEvents({ events }: { events: readonly GuardrailEvent[] }) {
  if (events.length === 0) return null;
  return (
    <section aria-label="Eventos de guardrail" className="grid gap-2">
      <h3 className="text-sm font-medium">Guardrails</h3>
      <ul className="grid gap-1 text-sm">
        {events.map((event, index) => (
          <li key={`${event.phase}-${event.rule}-${index}`} className="flex flex-wrap items-center gap-2">
            <OutcomeBadge
              tone={event.action === "blocked" ? "error" : "pending"}
              label={labelOf(GUARDRAIL_ACTION_LABEL, event.action)}
            />
            <span>{labelOf(GUARDRAIL_RULE_LABEL, event.rule)}</span>
            <span className="text-muted-foreground">
              · {labelOf(GUARDRAIL_PHASE_LABEL, event.phase)}
              {event.iteration !== null && ` (iteração ${event.iteration})`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
