export const DEFAULT_CORS_ORIGINS = 'http://localhost:5173';

/** Origens do app liberadas por CORS e aceitas em requisições que alteram estado (`CORS_ORIGINS`, separadas por vírgula). */
export function parseCorsOrigins(env: Record<string, string | undefined>): string[] {
  return (env.CORS_ORIGINS ?? DEFAULT_CORS_ORIGINS)
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '');
}

export const ALLOWED_ORIGINS = Symbol('ALLOWED_ORIGINS');
