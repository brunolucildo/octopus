import { useSyncExternalStore, type ComponentProps, type MouseEvent } from "react";

/**
 * Roteador mínimo para duas telas (`/` e `/rag`; ADR 0008): lê o caminho de `window.location` e navega com
 * `history.pushState`. Sem parâmetros de rota nem rotas aninhadas; se isso aparecer, trocar por uma biblioteca.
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
