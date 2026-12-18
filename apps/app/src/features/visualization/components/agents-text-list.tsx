import type { SceneAgent } from "../reducer";
import { StateBadge } from "./state-badge";

type AgentsTextListProps = {
  agents: readonly SceneAgent[];
  onSelect: (id: string, opener: HTMLElement | null) => void;
};

/** Os mesmos agentes da cena, em texto: o que sobra quando não há WebGL (R17). */
export function AgentsTextList({ agents, onSelect }: AgentsTextListProps) {
  return (
    <ul aria-label="Agentes" className="grid gap-2 sm:grid-cols-2">
      {agents.map((agent) => (
        <li key={agent.id}>
          <button
            type="button"
            onClick={(event) => onSelect(agent.id, event.currentTarget)}
            className="flex w-full flex-col items-start gap-1 rounded-lg border bg-card px-4 py-3 text-left transition-colors hover:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="font-display font-semibold">{agent.name}</span>
            <StateBadge state={agent.state} />
            <span className="line-clamp-2 text-sm text-muted-foreground">
              <span className="sr-only">Raciocínio: </span>
              {agent.lastReasoning ?? "—"}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
