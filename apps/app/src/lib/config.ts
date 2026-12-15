export const DEFAULT_API_URL = "http://localhost:3002";

/** Normaliza a URL base: usa o padrão quando vazia e remove barras finais. */
export function resolveApiUrl(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") return DEFAULT_API_URL;
  return trimmed.replace(/\/+$/, "");
}

export const API_URL = resolveApiUrl(import.meta.env.VITE_API_URL);
