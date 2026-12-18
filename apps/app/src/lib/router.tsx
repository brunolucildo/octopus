import { useSyncExternalStore, type ComponentProps, type MouseEvent } from "react";

/**
 * Roteador mínimo (ADR 0009): lê o caminho de `window.location` e navega com `history.pushState`. Sem parâmetros
 * de rota nem rotas aninhadas; se isso aparecer, trocar por uma biblioteca.
 */

const NAVIGATE_EVENT = "app:navigate";

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(NAVIGATE_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(NAVIGATE_EVENT, onChange);
  };
}

/** Caminho atual sem barra final (`/rag/` → `/rag`; a raiz continua `/`). */
export function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

const getPath = () => normalizePath(window.location.pathname);

export function usePathname(): string {
  return useSyncExternalStore(subscribe, getPath, () => "/");
}

export function navigate(to: string) {
  if (normalizePath(to) === getPath()) return;
  window.history.pushState(null, "", to);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

/** Rota canônica da tela de Agentes (spec 0019, R2): `/` só redireciona para cá. */
export const AGENTS_PATH = "/agents";

/**
 * Troca `/` por `/agents` com `replaceState`, preservando query e hash (ex.: `?agentId=`), sem criar entrada no
 * histórico. Devolve `true` se redirecionou.
 */
export function redirectRootToAgents(): boolean {
  if (getPath() !== "/") return false;
  window.history.replaceState(null, "", `${AGENTS_PATH}${window.location.search}${window.location.hash}`);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
  return true;
}

type LinkProps = Omit<ComponentProps<"a">, "href"> & { to: string };

/** `<a>` que navega sem recarregar; Ctrl/Cmd/Shift-clique, botão do meio e `target` mantêm o comportamento do navegador. */
export function Link({ to, onClick, target, ...props }: LinkProps) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (target !== undefined && target !== "_self")
    ) {
      return;
    }
    event.preventDefault();
    navigate(to);
  }

  return <a {...props} href={to} target={target} onClick={handleClick} />;
}
