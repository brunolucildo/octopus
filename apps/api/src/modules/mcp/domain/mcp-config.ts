export type McpConfig = {
  enabled: boolean;
};

/** Configuração inválida: a API não sobe. A mensagem nomeia a variável. */
export class McpConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpConfigError';
  }
}

type Env = Record<string, string | undefined>;

/**
 * Lê `MCP_ENABLED` (spec 0016, R1). Ausente = `false`: o endpoint MCP é opt-in porque não tem autenticação.
 * O valor é lido uma vez, na montagem da aplicação; mudá-lo exige reiniciar a API.
 */
export function loadMcpConfig(env: Env): McpConfig {
  const raw = env.MCP_ENABLED?.trim().toLowerCase();
  if (raw === undefined || raw === '' || raw === 'false') return { enabled: false };
  if (raw === 'true') return { enabled: true };
  throw new McpConfigError('MCP_ENABLED inválida: use "true" ou "false".');
}
