import { useEffect, useLayoutEffect, useRef } from "react";
import { redirectRootToAgents, usePathname } from "@/lib/router";
import { AccountPage } from "@/routes/account-page";
import { AgentsPage } from "@/routes/agents-page";
import { ChatPage } from "@/routes/chat-page";
import { NotFoundPage } from "@/routes/not-found-page";
import { RagPage } from "@/routes/rag-page";

const TITLES: Readonly<Record<string, string>> = {
  "/agents": "Agentes",
  "/chat": "Chat",
  "/rag": "Base de conhecimento",
  "/conta": "Minha conta",
};

/**
 * Escolhe a página pelo caminho (ADR 0009), atualiza o título e leva o foco ao conteúdo ao navegar. `/` não é
 * página: redireciona para `/agents` (spec 0019, R2) sem contar como navegação (o foco não pula).
 */
export function App() {
  const pathname = usePathname();
  const firstRender = useRef(true);

  useLayoutEffect(() => {
    redirectRootToAgents();
  }, [pathname]);

  useEffect(() => {
    if (pathname === "/") return;
    document.title = `${TITLES[pathname] ?? "Página não encontrada"} · Octopus`;
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    document.getElementById("conteudo")?.focus();
  }, [pathname]);

  if (pathname === "/") return null;
  if (pathname === "/agents") return <AgentsPage />;
  if (pathname === "/chat") return <ChatPage />;
  if (pathname === "/rag") return <RagPage />;
  if (pathname === "/conta") return <AccountPage />;
  return <NotFoundPage />;
}
