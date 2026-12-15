/** Eventos do app que a Palmeirinha acompanha (spec 0006, R6). */
export type MascotEventName =
  | "run-started"
  | "run-completed"
  | "run-failed"
  | "agent-created"
  | "agent-removed";

type Listener = (name: MascotEventName) => void;

const listeners = new Set<Listener>();

/** Sem ouvintes (mascote oculto ou fora da tela) é um no-op: os fluxos do app não dependem dele. */
export function emitMascotEvent(name: MascotEventName): void {
  for (const listener of listeners) listener(name);
}

export function subscribeMascotEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
