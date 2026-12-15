import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { fetchSession, login, logout, register } from "./api";
import type { AuthUser, LoginPayload, RegisterPayload } from "./types";

export const SESSION_KEY = ["session"] as const;

/** Descarta todo dado remoto do usuário anterior e define a sessão (R10): nada de conta alheia em cache. */
export function resetSession(queryClient: QueryClient, user: AuthUser | null): void {
  void queryClient.cancelQueries();
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== SESSION_KEY[0] });
  queryClient.setQueryData(SESSION_KEY, user);
}

export function useSessionQuery() {
  return useQuery({
    queryKey: SESSION_KEY,
    queryFn: ({ signal }) => fetchSession(signal),
    staleTime: Infinity,
  });
}

/** Usuário já carregado pelo `AuthGate`, sem disparar requisição (usado no cabeçalho). */
export function useCurrentUser(): AuthUser | null {
  const { data } = useQuery({
    queryKey: SESSION_KEY,
    queryFn: ({ signal }) => fetchSession(signal),
    enabled: false,
  });
  return data ?? null;
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: LoginPayload) => login(payload),
    onSuccess: (user) => resetSession(queryClient, user),
  });
}

/** O cadastro não abre sessão: em seguida o formulário entra com as mesmas credenciais. */
export function useRegister() {
  return useMutation({ mutationFn: (payload: RegisterPayload) => register(payload) });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => logout(),
    onSuccess: () => resetSession(queryClient, null),
  });
}
