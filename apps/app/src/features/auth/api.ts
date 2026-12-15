import { ApiError, apiRequest, invalidResponseError } from "@/lib/api-client";
import { authUserSchema, type AuthUser, type LoginPayload, type RegisterPayload } from "./types";

function parseUser(data: unknown): AuthUser {
  const result = authUserSchema.safeParse(data);
  if (!result.success) throw invalidResponseError();
  return result.data;
}

/** `null` quando não há sessão (401); qualquer outra falha sobe para a tela mostrar o erro. */
export async function fetchSession(signal?: AbortSignal): Promise<AuthUser | null> {
  try {
    return parseUser(await apiRequest("/auth/me", { signal }));
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export async function login(payload: LoginPayload): Promise<AuthUser> {
  return parseUser(await apiRequest("/auth/login", { method: "POST", body: payload }));
}

export async function register(payload: RegisterPayload): Promise<AuthUser> {
  return parseUser(await apiRequest("/auth/register", { method: "POST", body: payload }));
}

export async function logout(): Promise<void> {
  await apiRequest("/auth/logout", { method: "POST" });
}

