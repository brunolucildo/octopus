import type { VisualizationState } from "./types";

/** Token do tema (`--<nome>` em `index.css`) de cada parte da cena: nada de hex no código 3D (spec 0018, R4). */
export const STATE_TOKEN: Record<VisualizationState, string> = {
  inactive: "muted-foreground",
  idle: "foreground",
  running: "primary",
  awaiting_approval: "warning",
  completed: "success",
  failed: "destructive",
};

export const SCENE_TOKENS = ["background", "primary", "border", "foreground", ...Object.values(STATE_TOKEN)] as const;

/** Lê o valor atual de uma variável do tema; vazio quando ela não existe. */
export function readToken(name: string, root: Element = document.documentElement): string {
  return getComputedStyle(root).getPropertyValue(`--${name}`).trim();
}
