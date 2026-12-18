import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import type { SceneAgent } from "../reducer";
import { AgentsSceneController } from "../scene-controller";
import { StateBadge } from "./state-badge";

type AgentsSceneProps = {
  agents: readonly SceneAgent[];
  selectedId: string | null;
  onSelect: (id: string, opener: HTMLElement | null) => void;
  /** O WebGL falhou ao iniciar: a página troca a cena pelo fallback em texto (R17). */
  onUnavailable: () => void;
};

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Canvas do Three.js e, por cima, um rótulo por agente que segue o nó na tela. Os rótulos são botões de
 * verdade: teclado e leitor de tela chegam aos agentes por eles, não pelo canvas (R18).
 */
export default function AgentsScene({ agents, selectedId, onSelect, onUnavailable }: AgentsSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<AgentsSceneController | null>(null);
  const labelRefs = useRef(new Map<string, HTMLButtonElement>());
  const onSelectRef = useRef(onSelect);
  const onUnavailableRef = useRef(onUnavailable);
  onSelectRef.current = onSelect;
  onUnavailableRef.current = onUnavailable;

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    let controller: AgentsSceneController;
    try {
      controller = new AgentsSceneController({
        container,
        reducedMotion: prefersReducedMotion(),
        onSelect: (id) => onSelectRef.current(id, labelRefs.current.get(id) ?? null),
        onProject: (id, x, y, visible) => {
          const label = labelRefs.current.get(id);
          if (label === undefined) return;
          label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, 1.1rem)`;
          label.style.visibility = visible ? "visible" : "hidden";
        },
      });
    } catch {
      onUnavailableRef.current();
      return;
    }
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.setNodes(agents.map((agent) => ({ id: agent.id, state: agent.state })));
  }, [agents]);

  return (
    <div className="relative size-full overflow-hidden">
      <div ref={containerRef} className="absolute inset-0" />
      <ul aria-label="Agentes na cena" className="pointer-events-none absolute inset-0">
        {agents.map((agent) => (
          <li key={agent.id}>
            <button
              type="button"
              ref={(element) => {
                if (element === null) labelRefs.current.delete(agent.id);
                else labelRefs.current.set(agent.id, element);
              }}
              onClick={(event) => onSelect(agent.id, event.currentTarget)}
              aria-pressed={selectedId === agent.id}
              style={{ visibility: "hidden" }}
              className={cn(
                "pointer-events-auto absolute top-0 left-0 flex w-max max-w-36 flex-col sm:max-w-56 items-center gap-0.5 rounded-md border bg-card/85 px-2.5 py-1.5 text-center shadow-sm backdrop-blur-sm transition-colors will-change-transform hover:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
                selectedId === agent.id && "border-primary",
              )}
            >
              <span className="max-w-full truncate font-display text-sm font-semibold">{agent.name}</span>
              <StateBadge state={agent.state} />
              {/* Na tela estreita o texto sai do rótulo (fica no painel e para o leitor de tela), para os rótulos não se cobrirem. */}
              <span className="line-clamp-2 max-w-full text-xs text-muted-foreground max-sm:sr-only">
                <span className="sr-only">Raciocínio: </span>
                {agent.lastReasoning ?? "—"}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
