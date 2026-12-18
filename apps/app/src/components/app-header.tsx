import { UserMenu } from "@/features/auth/components/user-menu";
import { MascotToggle } from "@/features/mascot/components/mascot-toggle";
import { Link, usePathname } from "@/lib/router";
import { cn } from "@/lib/utils";
import { BrandLogo } from "@/components/brand/brand-logo";

export const NAV_ITEMS = [
  { to: "/agents", label: "Agentes" },
  { to: "/chat", label: "Chat" },
  { to: "/rag", label: "RAG" },
  // Nome acessível completo; o texto curto cabe na linha de 375 px e está contido no nome (WCAG 2.5.3).
  { to: "/visualization", label: "3D", ariaLabel: "Visualização 3D" },
  { to: "/conta", label: "Conta" },
] as const;

/**
 * Cabeçalho comum, idêntico em todas as páginas (spec 0020, R16): marca, navegação principal e, à direita, só as
 * ações globais (mascote e usuário). Ação de uma página fica no conteúdo dela, nunca aqui.
 */
export function AppHeader() {
  const pathname = usePathname();

  return (
    <header className="border-b bg-card/60">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <BrandLogo />
        </div>

        <nav aria-label="Principal" className="order-last w-full sm:order-none sm:w-auto">
          <ul className="flex items-center gap-1">
            {NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  aria-current={pathname === item.to ? "page" : undefined}
                  aria-label={"ariaLabel" in item ? item.ariaLabel : undefined}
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
          <MascotToggle />
          <UserMenu />
        </div>
      </div>
    </header>
  );
}
