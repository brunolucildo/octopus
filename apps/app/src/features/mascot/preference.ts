import { useSyncExternalStore } from "react";

/** Chave do `localStorage` (spec 0006, R7). */
export const MASCOT_STORAGE_KEY = "multi-agents:mascot";

type Listener = () => void;

const listeners = new Set<Listener>();
/** Valor da sessão; vale mesmo se o `localStorage` falhar (modo privativo, cota). */
let sessionValue: boolean | null = null;

function readStored(): boolean {
  try {
    return window.localStorage.getItem(MASCOT_STORAGE_KEY) !== "hidden";
  } catch {
    return true;
  }
}

function getSnapshot(): boolean {
  return sessionValue ?? readStored();
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setMascotVisible(visible: boolean): void {
  sessionValue = visible;
  try {
    window.localStorage.setItem(MASCOT_STORAGE_KEY, visible ? "visible" : "hidden");
  } catch {
    // Sem armazenamento a preferência vale só nesta sessão.
  }
  for (const listener of listeners) listener();
}

/** Botão e mascote usam o mesmo estado: o botão fica na página e o mascote no ponto de entrada. */
export function useMascotVisible(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => true);
}
