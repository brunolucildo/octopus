import { ArrowLeft, Plus, RotateCw } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import { AppHeader } from "@/components/app-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { AgentVisualizationPanel } from "@/features/visualization/components/agent-visualization-panel";
import { AgentsTextList } from "@/features/visualization/components/agents-text-list";
import { useVisualization } from "@/features/visualization/hooks";
import { CONNECTION_LABEL, VISUALIZATION_STATE_LABEL, VISUALIZATION_STATES } from "@/features/visualization/types";
import { detectWebGL } from "@/features/visualization/webgl";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";

/** O Three.js só baixa quando a cena abre (fica fora do pacote das outras páginas). */
const AgentsScene = lazy(() => import("@/features/visualization/components/agents-scene"));

const CONNECTION_DOT: Record<keyof typeof CONNECTION_LABEL, string> = {
  connecting: "bg-muted-foreground",
  connected: "bg-success",
  reconnecting: "bg-warning motion-safe:animate-pulse",
  unauthorized: "bg-destructive",
};

/**
 * Visualização 3D dos agentes (spec 0018): a cena ocupa toda a área abaixo do cabeçalho padrão (spec 0020),
 * com o estado de cada agente ao vivo pelo WebSocket e um painel somente leitura ao selecionar um agente.
 */
export function VisualizationPage() {
  const { query, agents, connection } = useVisualization();
  const [webgl, setWebgl] = useState(detectWebGL);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const openerRef = useRef<HTMLElement | null>(null);

  const selected = agents?.find((agent) => agent.id === selectedId) ?? null;

  function select(id: string, opener: HTMLElement | null) {
    openerRef.current = opener;
    setSelectedId(id);
    setPanelOpen(true);
  }

  function restoreFocus(event: Event) {
    // Fechar o painel devolve o foco ao rótulo do agente (R18).
    const opener = openerRef.current;
    if (!opener?.isConnected) return;
    event.preventDefault();
    opener.focus();
  }

  return (
    <div className="flex h-dvh flex-col">
      <a
        href="#conteudo"
        className="sr-only rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:absolute focus:top-3 focus:left-4 focus:z-50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        Ir para o conteúdo
      </a>
      <AppHeader />

      <main id="conteudo" tabIndex={-1} className="relative min-h-0 flex-1 outline-none">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-start justify-between gap-3 p-4 sm:px-6">
          <div className="pointer-events-auto flex flex-col gap-1">
            <h1 className="font-display text-2xl font-semibold tracking-tight">Visualização 3D</h1>
            <Link
              to="/agents"
              className="inline-flex items-center gap-1 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              Voltar para a lista de agentes
            </Link>
          </div>
          <p
            role="status"
            className="pointer-events-auto inline-flex items-center gap-2 rounded-full border bg-card/85 px-3 py-1 text-xs font-medium backdrop-blur-sm"
          >
            <span aria-hidden="true" className={cn("size-2 rounded-full", CONNECTION_DOT[connection])} />
            <span className="sr-only">Tempo real: </span>
            {CONNECTION_LABEL[connection]}
            {query.isFetching && agents !== null && <span className="text-muted-foreground">· sincronizando</span>}
          </p>
        </div>

        <Body
          query={query}
          agents={agents}
          webgl={webgl}
          selectedId={panelOpen ? selectedId : null}
          onSelect={select}
          onUnavailable={() => setWebgl(false)}
        />

        {agents !== null && agents.length > 0 && webgl && <Legend />}
      </main>

      <AgentVisualizationPanel
        agent={selected}
        open={panelOpen && selected !== null}
        onClose={() => setPanelOpen(false)}
        onCloseAutoFocus={restoreFocus}
      />
    </div>
  );
}

type BodyProps = {
  query: ReturnType<typeof useVisualization>["query"];
  agents: ReturnType<typeof useVisualization>["agents"];
  webgl: boolean;
  selectedId: string | null;
  onSelect: (id: string, opener: HTMLElement | null) => void;
  onUnavailable: () => void;
};

function Body({ query, agents, webgl, selectedId, onSelect, onUnavailable }: BodyProps) {
  if (agents === null) {
    if (query.isError) {
      return (
        <Centered>
          <Alert variant="destructive" className="max-w-md">
            <AlertTitle>Não foi possível carregar a visualização</AlertTitle>
            <AlertDescription>
              <p>{query.error.message}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3 text-foreground"
                onClick={() => void query.refetch()}
                disabled={query.isFetching}
              >
                <RotateCw className={cn(query.isFetching && "animate-spin")} aria-hidden="true" />
                {query.isFetching ? "Tentando…" : "Tentar novamente"}
              </Button>
            </AlertDescription>
          </Alert>
        </Centered>
      );
    }
    return (
      <Centered>
        <p role="status" className="text-sm text-muted-foreground motion-safe:animate-pulse">
          Carregando os agentes…
        </p>
      </Centered>
    );
  }

  if (agents.length === 0) {
    return (
      <Centered>
        <div className="flex max-w-md flex-col items-start gap-4 rounded-lg border border-dashed bg-card/60 px-6 py-8">
          <div>
            <h2 className="font-display text-lg font-semibold text-balance">Nenhum agente para mostrar</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Cada agente vira um braço do polvo. Crie o primeiro na tela de Agentes e volte para vê-lo aqui.
            </p>
          </div>
          <Button asChild>
            <Link to="/agents">
              <Plus aria-hidden="true" />
              Ir para Agentes
            </Link>
          </Button>
        </div>
      </Centered>
    );
  }

  if (!webgl) {
    return (
      <div className="absolute inset-0 overflow-y-auto px-4 pt-28 pb-8 sm:px-6">
        <div className="mx-auto max-w-3xl">
          <Alert className="mb-4">
            <AlertTitle>A cena 3D não está disponível neste navegador</AlertTitle>
            <AlertDescription>
              <p>
                Sem WebGL, os agentes aparecem em lista, com o mesmo estado ao vivo.{" "}
                <Link to="/agents" className="underline underline-offset-4">
                  Voltar para a lista de agentes
                </Link>
              </p>
            </AlertDescription>
          </Alert>
          <AgentsTextList agents={agents} onSelect={onSelect} />
        </div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0">
      <Suspense
        fallback={
          <Centered>
            <p role="status" className="text-sm text-muted-foreground">
              Preparando a cena…
            </p>
          </Centered>
        }
      >
        <AgentsScene agents={agents} selectedId={selectedId} onSelect={onSelect} onUnavailable={onUnavailable} />
      </Suspense>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="absolute inset-0 grid place-items-center px-4">{children}</div>;
}

const LEGEND_DOT: Record<(typeof VISUALIZATION_STATES)[number], string> = {
  inactive: "bg-muted-foreground",
  idle: "bg-foreground",
  running: "bg-primary",
  awaiting_approval: "bg-warning",
  completed: "bg-success",
  failed: "bg-destructive",
};

function Legend() {
  return (
    <ul
      aria-label="Legenda dos estados"
      className="pointer-events-none absolute bottom-4 left-4 z-10 flex max-w-[calc(100%-2rem)] flex-wrap gap-x-3 gap-y-1 rounded-md border bg-card/85 px-3 py-2 text-xs backdrop-blur-sm sm:left-6"
    >
      {VISUALIZATION_STATES.map((state) => (
        <li key={state} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={cn("size-2 rounded-full", LEGEND_DOT[state])} />
          {VISUALIZATION_STATE_LABEL[state]}
        </li>
      ))}
    </ul>
  );
}
