import { z } from 'zod';
import { AgentValidationError } from '../domain/errors.js';
import { normalizeAllowedTools } from './normalize-allowed-tools.js';
import type { AgentTool } from './ports/agent-tool.js';

const tool = (id: string): AgentTool => ({ id, description: id, inputSchema: z.object({}), execute: async () => ({}) });
const registry = { list: () => [tool('a'), tool('b')] };

describe('normalizeAllowedTools', () => {
  it('aceita ids do catálogo e remove repetidos mantendo a ordem', () => {
    expect(normalizeAllowedTools(['b', 'a', 'b'], registry)).toEqual(['b', 'a']);
  });

  it('aceita lista vazia', () => {
    expect(normalizeAllowedTools([], registry)).toEqual([]);
  });

  it('recusa ids que não existem no catálogo, citando cada um', () => {
    const run = () => normalizeAllowedTools(['a', 'x', 'y', 'x'], registry);

    expect(run).toThrow(AgentValidationError);
    expect(() => run()).toThrow('Dados inválidos para agente.');
    try {
      run();
    } catch (error) {
      expect((error as AgentValidationError).details).toEqual([
        'allowedTools: Tool desconhecida: "x".',
        'allowedTools: Tool desconhecida: "y".',
      ]);
    }
  });
});
