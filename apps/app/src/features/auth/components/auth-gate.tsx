import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { UNAUTHORIZED_EVENT } from "@/lib/api-client";
import { resetSession, useSessionQuery } from "../hooks";
import { AuthPage } from "./auth-page";

/**
 * Só mostra o app com sessão válida (spec 0014, R10): sem sessão vê o login, sem flash de conteúdo protegido.
 * Um `401` em qualquer chamada do app descarta os dados em cache e volta ao login com o aviso de sessão expirada.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const session = useSessionQuery();
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    function handleUnauthorized() {
      setExpired(true);
      resetSession(queryClient, null);
    }
    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized);
  }, [queryClient]);

  if (session.isPending) {
    return (
      <main
        aria-busy="true"
        aria-label="Verificando sessão"
        className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-3 px-4"
      >
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </main>
    );
  }

  if (session.isError) {
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 px-4">
        <p role="alert" className="text-sm text-destructive">
          {session.error instanceof Error ? session.error.message : "Não foi possível verificar a sessão."}
        </p>
        <div>
          <Button variant="outline" onClick={() => void session.refetch()}>
            Tentar novamente
          </Button>
        </div>
      </main>
    );
  }

  if (session.data === null) {
    return <AuthPage expired={expired} onAuthenticated={() => setExpired(false)} />;
  }

  return <>{children}</>;
}
