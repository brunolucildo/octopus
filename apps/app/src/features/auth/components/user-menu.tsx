import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useCurrentUser, useLogout } from "../hooks";

/** Usuário da sessão e botão Sair, à direita do cabeçalho. Sem sessão carregada (ex.: testes de página) não aparece. */
export function UserMenu() {
  const user = useCurrentUser();
  const logout = useLogout();

  if (user === null) return null;

  return (
    <div className="flex items-center gap-1 sm:gap-2">
      <span className="hidden max-w-48 truncate text-sm text-muted-foreground sm:inline" title={user.email}>
        {user.name ?? user.email}
      </span>
      <Button
        variant="ghost"
        size="sm"
        disabled={logout.isPending}
        onClick={() =>
          logout.mutate(undefined, {
            onError: () => toast.error("Não foi possível sair. Tente novamente."),
          })
        }
      >
        {logout.isPending ? "Saindo…" : "Sair"}
      </Button>
    </div>
  );
}
