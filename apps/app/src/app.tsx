import { useEffect, useRef } from "react";
import { usePathname } from "@/lib/router";
import { AccountPage } from "@/routes/account-page";
import { AgentsPage } from "@/routes/agents-page";
import { NotFoundPage } from "@/routes/not-found-page";
import { RagPage } from "@/routes/rag-page";

const TITLES: Readonly<Record<string, string>> = {
  "/": "Agentes",
  "/rag": "Base de conhecimento",
  "/conta": "Minha conta",
};

/** Escolhe a página pelo caminho (ADR 0008), atualiza o título e leva o foco ao conteúdo ao navegar. */
export function App() {
  const pathname = usePathname();
  const firstRender = useRef(true);

  useEffect(() => {
    document.title = `${TITLES[pathname] ?? "Página não encontrada"} · Octopus`;
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    document.getElementById("conteudo")?.focus();
  }, [pathname]);

  if (pathname === "/") return <AgentsPage />;
  if (pathname === "/rag") return <RagPage />;
  if (pathname === "/conta") return <AccountPage />;
  return <NotFoundPage />;
}
