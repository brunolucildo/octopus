import { AgentValidationError } from '../domain/errors.js';
import type { ToolRegistry } from './ports/tool-registry.js';

/** Remove repetidos (mantendo a ordem) e recusa ids que não existem no catálogo de tools. */
export function normalizeAllowedTools(ids: readonly string[], registry: ToolRegistry): string[] {
  const known = new Set(registry.list().map((tool) => tool.id));
  const unknown = [...new Set(ids.filter((id) => !known.has(id)))];
  if (unknown.length > 0) {
    throw new AgentValidationError(unknown.map((id) => `allowedTools: Tool desconhecida: "${id}".`));
  }
  return [...new Set(ids)];
}
