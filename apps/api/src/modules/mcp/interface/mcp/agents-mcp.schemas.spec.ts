import { updateAgentMcpSchema } from './agents-mcp.schemas.js';

const ID = '00000000-0000-4000-8000-000000000001';

describe('updateAgentMcpSchema', () => {
  it('aceita o id com um campo do PATCH', () => {
    expect(updateAgentMcpSchema.safeParse({ id: ID, status: 'inactive' }).success).toBe(true);
  });

  it('aceita null para limpar description, defaultPrompt e trigger', () => {
    expect(updateAgentMcpSchema.safeParse({ id: ID, description: null, defaultPrompt: null, trigger: null }).success).toBe(true);
  });

  it('exige o id', () => {
    expect(updateAgentMcpSchema.safeParse({ status: 'inactive' }).success).toBe(false);
  });

  it('recusa id que não é UUID', () => {
    const result = updateAgentMcpSchema.safeParse({ id: 'abc', status: 'inactive' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('ID do agente deve ser um UUID válido.');
  });

  it('recusa só o id, pedindo ao menos um campo', () => {
    const result = updateAgentMcpSchema.safeParse({ id: ID });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('Informe ao menos um campo para atualizar além do id.');
  });

  it('recusa campos desconhecidos e as mesmas regras do PATCH (temperatura fora do passo)', () => {
    expect(updateAgentMcpSchema.safeParse({ id: ID, extra: 1 }).success).toBe(false);
    expect(updateAgentMcpSchema.safeParse({ id: ID, temperature: 0.15 }).success).toBe(false);
  });
});
