/** Log estruturado do cache; satisfeito pelo `Logger` do Nest. Nunca recebe conteúdo, chave de cache nem URL. */
export type CacheLogger = {
  log(event: Record<string, unknown>): void;
  warn(event: Record<string, unknown>): void;
};

export function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}
