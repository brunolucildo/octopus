import { AgentAllowedToolsPolicy } from './agent-allowed-tools-policy.js';

describe('AgentAllowedToolsPolicy', () => {
  const policy = new AgentAllowedToolsPolicy();

  it('libera só as tools listadas no agente', () => {
    const agent = { allowedTools: ['get_temperature'] };

    expect(policy.canUse(agent, 'get_temperature')).toBe(true);
    expect(policy.canUse(agent, 'outra')).toBe(false);
  });

  it('não libera nada quando a lista está vazia', () => {
    expect(policy.canUse({ allowedTools: [] }, 'get_temperature')).toBe(false);
  });
});
