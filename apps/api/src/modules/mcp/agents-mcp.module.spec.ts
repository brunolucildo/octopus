import { Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import { AgentsMcpModule } from './agents-mcp.module.js';
import { McpConfigError } from './domain/mcp-config.js';

describe('AgentsMcpModule.forRoot', () => {
  let warn: MockInstance<Logger['warn']>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sem MCP_ENABLED devolve um módulo vazio: nenhuma tool, nenhum endpoint, nenhum aviso (R1)', () => {
    const dynamic = AgentsMcpModule.forRoot({});

    expect(dynamic.module).toBe(AgentsMcpModule);
    expect(dynamic.imports).toBeUndefined();
    expect(dynamic.providers).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('com MCP_ENABLED=false também fica vazio', () => {
    const dynamic = AgentsMcpModule.forRoot({ MCP_ENABLED: 'false' });

    expect(dynamic.imports).toBeUndefined();
    expect(dynamic.providers).toBeUndefined();
  });

  it('com MCP_ENABLED=true registra as tools e avisa que o endpoint exige API key Bearer (spec 0017)', () => {
    const dynamic = AgentsMcpModule.forRoot({ MCP_ENABLED: 'true' });

    expect(dynamic.imports?.length).toBe(2);
    expect(dynamic.providers).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain('Authorization: Bearer');
    expect(message).not.toContain('SEM autenticação');
  });

  it('valor inválido impede a montagem, citando a variável (R1)', () => {
    expect(() => AgentsMcpModule.forRoot({ MCP_ENABLED: 'talvez' })).toThrow(McpConfigError);
    expect(() => AgentsMcpModule.forRoot({ MCP_ENABLED: 'talvez' })).toThrow(/MCP_ENABLED/);
  });
});
