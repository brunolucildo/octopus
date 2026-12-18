import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AppHeader } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { AgentDetailSheet } from "@/features/agents/components/agent-detail-sheet";
import { AgentFormSheet, type FormMode } from "@/features/agents/components/agent-form-sheet";
import { AgentsList } from "@/features/agents/components/agents-list";
import { useAgentsQuery } from "@/features/agents/hooks";
import { AGENTS_PATH } from "@/lib/router";

type PanelView = "closed" | "detail" | "form";

/** `?agentId=` da URL (deep-link da visualização 3D, spec 0018 R14), lido uma vez ao abrir a tela. */
function readAgentIdParam(): string | null {
  const value = new URLSearchParams(window.location.search).get("agentId");
  return value === null || value.trim() === "" ? null : value;
}

export function AgentsPage() {
  const query = useAgentsQuery();
  const [view, setView] = useState<PanelView>("closed");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<FormMode>("create");
  // O Radix só devolve o foco a um `Trigger`; como os painéis abrem por estado, guardamos quem os abriu.
  const openerRef = useRef<HTMLElement | null>(null);
  const [deepLinkId, setDeepLinkId] = useState(readAgentIdParam);

  // Abre o detalhe do agente do deep-link assim que a lista chega; agente que não existe só gera um aviso.
  useEffect(() => {
    if (deepLinkId === null || query.data === undefined) return;
    setDeepLinkId(null);
    // Tira a query da URL: recarregar a página não reabre o painel.
    window.history.replaceState(null, "", `${AGENTS_PATH}${window.location.hash}`);
    if (query.data.some((agent) => agent.id === deepLinkId)) {
      setSelectedId(deepLinkId);
      setView("detail");
    } else {
      toast.info("O agente do link não foi encontrado. Ele pode ter sido removido.");
    }
  }, [deepLinkId, query.data]);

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
      <AppHeader />

      <main
        id="conteudo"
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl px-4 pt-8 pb-20 outline-none sm:px-6 sm:pt-10 sm:pb-20"
      >
        <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight text-balance">Agentes</h1>
            <p className="mt-1 max-w-prose text-muted-foreground">
              Defina o que cada agente faz, com qual modelo e quando ele dispara.
            </p>
          </div>
          <div className="flex items-center gap-4">
            <p aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
              {count === undefined ? "" : count === 1 ? "1 agente" : `${count} agentes`}
            </p>
            <Button onClick={openCreate}>
              <Plus aria-hidden="true" />
              Novo agente
            </Button>
          </div>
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
