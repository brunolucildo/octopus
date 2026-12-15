const STATE_CHANGING_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Proteção contra CSRF (R7): requisição que altera estado e traz `Origin` só passa se a origem está em
 * `CORS_ORIGINS` ou é a própria API (a página `/docs`). Sem `Origin` (curl, servidor) não é requisição de
 * navegador, então não há o que checar.
 */
export function isOriginAllowed(
  method: string,
  origin: string | undefined,
  host: string | undefined,
  allowedOrigins: readonly string[],
): boolean {
  if (!STATE_CHANGING_METHODS.has(method.toUpperCase())) return true;
  if (origin === undefined || origin === '') return true;
  if (allowedOrigins.includes(origin)) return true;
  try {
    return host !== undefined && new URL(origin).host === host;
  } catch {
    return false;
  }
}
