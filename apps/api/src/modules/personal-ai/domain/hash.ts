import { createHash } from 'node:crypto';

/** Hash estável do conteúdo normalizado (minúsculas, espaços comprimidos) para deduplicar. */
export function contentHash(content: string): string {
  const normalized = content.toLowerCase().replace(/\s+/g, ' ').trim();
  return createHash('sha256').update(normalized).digest('hex');
}
