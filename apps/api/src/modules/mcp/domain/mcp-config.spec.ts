import { loadMcpConfig, McpConfigError } from './mcp-config.js';

describe('loadMcpConfig', () => {
  it('fica desligado quando a variável não existe ou está vazia', () => {
    expect(loadMcpConfig({})).toEqual({ enabled: false });
    expect(loadMcpConfig({ MCP_ENABLED: '' })).toEqual({ enabled: false });
    expect(loadMcpConfig({ MCP_ENABLED: '   ' })).toEqual({ enabled: false });
  });

  it('liga só com "true", ignorando espaços e caixa', () => {
    expect(loadMcpConfig({ MCP_ENABLED: 'true' })).toEqual({ enabled: true });
    expect(loadMcpConfig({ MCP_ENABLED: ' TRUE ' })).toEqual({ enabled: true });
  });

  it('desliga com "false"', () => {
    expect(loadMcpConfig({ MCP_ENABLED: 'false' })).toEqual({ enabled: false });
  });

  it.each(['talvez', '1', 'yes', 'on'])('recusa o valor %s citando a variável', (value) => {
    expect(() => loadMcpConfig({ MCP_ENABLED: value })).toThrow(McpConfigError);
    expect(() => loadMcpConfig({ MCP_ENABLED: value })).toThrow(/MCP_ENABLED/);
  });
});
