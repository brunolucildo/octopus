import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/sora/600.css";
import "@fontsource/sora/700.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/app";
import { AuthGate } from "@/features/auth/components/auth-gate";
import { Toaster } from "@/components/ui/sonner";
import { Mascot } from "@/features/mascot/components/mascot";
import { shouldRetry } from "@/features/agents/hooks";
import { redirectRootToAgents } from "@/lib/router";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: shouldRetry, refetchOnWindowFocus: false },
  },
});

// `/` vira `/agents` antes do primeiro render (spec 0019, R2).
redirectRootToAgents();

const rootElement = document.getElementById("root");
if (rootElement === null) throw new Error("Elemento #root não encontrado.");

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthGate>
        <App />
      </AuthGate>
      <Mascot />
      <Toaster position="bottom-left" />
    </QueryClientProvider>
  </StrictMode>,
);
