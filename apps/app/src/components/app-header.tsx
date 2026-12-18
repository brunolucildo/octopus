import type { ReactNode } from "react";
import { UserMenu } from "@/features/auth/components/user-menu";
import { Link, usePathname } from "@/lib/router";
import { cn } from "@/lib/utils";

export const NAV_ITEMS = [
  { to: "/agents", label: "Agentes" },
  { to: "/chat", label: "Chat" },
  { to: "/rag", label: "RAG" },
  { to: "/conta", label: "Conta" },
] as const;

/** Cabeçalho comum das páginas: marca, navegação principal e (à direita) as ações da página. */
export function AppHeader({ children }: { children?: ReactNode }) {
  const pathname = usePathname();

  return (
    <header className="border-b bg-card/60">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <svg viewBox="0 0 32 32" aria-hidden="true" className="size-6">
            <circle cx="16" cy="16" r="5" className="fill-primary" />
            <circle
              cx="16"
              cy="16"
              r="10"
              className="fill-none stroke-primary/50"
              strokeWidth="2"
            />
          </svg>
          <span translate="no" className="text-base font-semibold tracking-tight">
            Octopus
          </span>
        </div>

        <nav aria-label="Principal" className="order-last w-full sm:order-none sm:w-auto">
          <ul className="flex items-center gap-1">
            {NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  aria-current={pathname === item.to ? "page" : undefined}
                  className={cn(
                    "inline-flex min-h-9 items-center rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
                    "aria-[current=page]:bg-secondary aria-[current=page]:text-foreground aria-[current=page]:underline aria-[current=page]:decoration-primary aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8",
                  )}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex items-center gap-1 sm:gap-2">
          {children}
          <UserMenu />
        </div>
      </div>
    </header>
  );
}
