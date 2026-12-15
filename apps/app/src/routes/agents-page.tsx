import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import { AppHeader } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { AgentDetailSheet } from "@/features/agents/components/agent-detail-sheet";
import { AgentFormSheet, type FormMode } from "@/features/agents/components/agent-form-sheet";
import { AgentsList } from "@/features/agents/components/agents-list";
import { MascotToggle } from "@/features/mascot/components/mascot-toggle";
import { useAgentsQuery } from "@/features/agents/hooks";

type PanelView = "closed" | "detail" | "form";

export function AgentsPage() {
  const query = useAgentsQuery();
  const [view, setView] = useState<PanelView>("closed");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<FormMode>("create");
  // O Radix só devolve o foco a um `Trigger`; como os painéis abrem por estado, guardamos quem os abriu.
  const openerRef = useRef<HTMLElement | null>(null);

  function rememberOpener() {
    if (view === "closed") {
      openerRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
  }

  function restoreFocus(event: Event) {
    const opener = openerRef.current;
    if (view !== "closed" || !opener?.isConnected) return;
    event.preventDefault();
    opener.focus();
  }

  function openCreate() {
    rememberOpener();
    setFormMode("create");
    setView("form");
  }

  const count = query.data?.length;

  return (
    <div className="min-h-dvh">
      <a
        href="#conteudo"
        className="sr-only rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:absolute focus:top-3 focus:left-4 focus:z-50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        Ir para o conteúdo
      </a>
      <AppHeader>
        <MascotToggle />
        <Button onClick={openCreate}>
          <Plus aria-hidden="true" />
          Novo agente
        </Button>
      </AppHeader>

      <main
        id="conteudo"
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl px-4 pt-8 pb-20 outline-none sm:px-6 sm:pt-10 sm:pb-20"
      >
        <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-balance">Agentes</h1>
            <p className="mt-1 max-w-prose text-muted-foreground">
              Defina o que cada agente faz, com qual modelo e quando ele dispara.
            </p>
          </div>
          <p aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
            {count === undefined ? "" : count === 1 ? "1 agente" : `${count} agentes`}
          </p>
        </div>

        <AgentsList
          query={query}
          onCreate={openCreate}
          onSelect={(agent) => {
            rememberOpener();
            setSelectedId(agent.id);
            setView("detail");
          }}
        />
      </main>

      <AgentDetailSheet
        open={view === "detail"}
        agentId={selectedId}
        onClose={() => setView("closed")}
        onEdit={(agent) => {
          setSelectedId(agent.id);
          setFormMode("edit");
          setView("form");
        }}
        onDeleted={() => setView("closed")}
        onCloseAutoFocus={restoreFocus}
      />

      <AgentFormSheet
        open={view === "form"}
        mode={formMode}
        agentId={selectedId}
        onClose={() => setView(formMode === "edit" ? "detail" : "closed")}
        onSaved={(agent) => {
          setSelectedId(agent.id);
          setView("detail");
        }}
        onCloseAutoFocus={restoreFocus}
      />
    </div>
  );
}
