import { useEffect, useLayoutEffect, useRef } from "react";
import { redirectRootToAgents, usePathname } from "@/lib/router";
import { AccountPage } from "@/routes/account-page";
import { AgentsPage } from "@/routes/agents-page";
import { ChatPage } from "@/routes/chat-page";
import { NotFoundPage } from "@/routes/not-found-page";
import { PersonalAiPage } from "@/routes/personal-ai-page";
import { RagPage } from "@/routes/rag-page";
import { VisualizationPage } from "@/routes/visualization-page";

const TITLES: Readonly<Record<string, string>> = {
  "/agents": "Agentes",
  "/chat": "Chat",
  "/rag": "Base de conhecimento",
  "/visualization": "Visualização 3D",
  "/conta": "Minha conta",
};

/** O Personal AI é um produto à parte (spec 0022, R17): título sem a marca da plataforma. */
const PERSONAL_AI_PATH = "/personal-ai";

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
    document.title =
      pathname === PERSONAL_AI_PATH
        ? "Personal AI"
        : `${TITLES[pathname] ?? "Página não encontrada"} · Octopus`;
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    // Nova página começa no topo, com o cabeçalho à vista; o foco vai ao conteúdo sem rolar a janela
    // (sem `preventScroll`, focar um `main` mais alto que a tela rolava a página para baixo do cabeçalho).
    document.documentElement.scrollTop = 0;
    document.getElementById("conteudo")?.focus({ preventScroll: true });
  }, [pathname]);

  if (pathname === "/") return null;
  if (pathname === "/agents") return <AgentsPage />;
  if (pathname === "/chat") return <ChatPage />;
  if (pathname === "/rag") return <RagPage />;
  if (pathname === "/visualization") return <VisualizationPage />;
  if (pathname === "/conta") return <AccountPage />;
  if (pathname === PERSONAL_AI_PATH) return <PersonalAiPage />;
  return <NotFoundPage />;
}
