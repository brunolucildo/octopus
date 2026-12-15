import { createAgentSchema, runAgentSchema, updateAgentSchema } from './agent.schemas.js';

describe('agent schemas', () => {
  it('aceita payload válido de criação com trigger webhook', () => {
    const result = createAgentSchema.safeParse({
      name: '  Meu Agente  ',
      description: 'desc',
      instructions: '  Faça algo ',
      trigger: { type: 'webhook', config: { endpoint: 'https://example.com/hook' } },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe('Meu Agente');
      expect(result.data.instructions).toBe('Faça algo');
    }
  });

  it('aceita trigger cron de 5 campos', () => {
    const result = createAgentSchema.safeParse({
      name: 'Agente Cron',
      instructions: 'Rode',
      defaultPrompt: 'Resuma as vendas de ontem.',
      trigger: { type: 'cron', config: { schedule: '0 9 * * 1-5' } },
    });

    expect(result.success).toBe(true);
  });

  it('aceita e normaliza model, e rejeita model vazio', () => {
    const accepted = createAgentSchema.safeParse({
      name: 'Agente',
      instructions: 'Faça',
      model: '  gpt-4o-mini  ',
    });

    expect(accepted.success).toBe(true);
    if (accepted.success) {
      expect(accepted.data.model).toBe('gpt-4o-mini');
    }

    expect(
      createAgentSchema.safeParse({ name: 'Agente', instructions: 'Faça', model: '   ' }).success,
    ).toBe(false);
  });

  it('aceita temperature de 0.1 a 2.0 em passos de 0.1', () => {
    for (const temperature of [0.1, 0.3, 0.7, 1, 1.5, 2]) {
      const result = createAgentSchema.safeParse({ name: 'A', instructions: 'B', temperature });
      expect(result.success, `temperature ${temperature}`).toBe(true);
    }
  });

  it('rejeita temperature fora da faixa, fora do passo ou que não é número', () => {
    for (const temperature of [0, 0.05, 0.15, 1.25, 2.1, 3, -0.5, '1', null, Number.NaN]) {
      const result = createAgentSchema.safeParse({ name: 'A', instructions: 'B', temperature });
      expect(result.success, `temperature ${String(temperature)}`).toBe(false);
    }
  });

  it('permite atualizar só a temperature', () => {
    expect(updateAgentSchema.safeParse({ temperature: 0.5 }).success).toBe(true);
    expect(updateAgentSchema.safeParse({ temperature: 2.5 }).success).toBe(false);
  });

  it('rejeita campos desconhecidos', () => {
    const result = createAgentSchema.safeParse({
      name: 'A',
      instructions: 'B',
      extra: 'nope',
    });

    expect(result.success).toBe(false);
  });

  it('rejeita trigger inválido', () => {
    expect(
      createAgentSchema.safeParse({
        name: 'A',
        instructions: 'B',
        trigger: { type: 'cron', config: { schedule: 'invalid' } },
      }).success,
    ).toBe(false);

    expect(
      createAgentSchema.safeParse({
        name: 'A',
        instructions: 'B',
        trigger: { type: 'webhook', config: { endpoint: 'ftp://x.com' } },
      }).success,
    ).toBe(false);
  });

  it('rejeita update vazio e aceita null para limpar campos opcionais', () => {
    expect(updateAgentSchema.safeParse({}).success).toBe(false);

    const result = updateAgentSchema.safeParse({ description: null, trigger: null });
    expect(result.success).toBe(true);
  });
});

describe('runAgentSchema', () => {
  it('aceita e normaliza a entrada', () => {
    const result = runAgentSchema.safeParse({ input: '  Oi  ' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.input).toBe('Oi');
  });

  it('aceita exatamente 10 000 caracteres e rejeita 10 001', () => {
    expect(runAgentSchema.safeParse({ input: 'a'.repeat(10_000) }).success).toBe(true);
    expect(runAgentSchema.safeParse({ input: 'a'.repeat(10_001) }).success).toBe(false);
  });

  it('rejeita entrada vazia, só espaços, não-texto e campos extras', () => {
    for (const body of [{ input: '' }, { input: '   ' }, { input: 42 }, { input: null }, { input: 'a', extra: 1 }]) {
      expect(runAgentSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });
});

describe('prompt padrão (agentes cron)', () => {
  const cron = { type: 'cron', config: { schedule: '0 9 * * 1-5' } };
  const webhook = { type: 'webhook', config: { endpoint: 'https://example.com/hook' } };

  it('exige defaultPrompt ao criar agente com trigger cron', () => {
    const base = { name: 'A', instructions: 'B', trigger: cron };

    const missing = createAgentSchema.safeParse(base);
    expect(missing.success).toBe(false);
    if (!missing.success) expect(missing.error.issues[0]?.path).toEqual(['defaultPrompt']);

    expect(createAgentSchema.safeParse({ ...base, defaultPrompt: null }).success).toBe(false);
    expect(createAgentSchema.safeParse({ ...base, defaultPrompt: '   ' }).success).toBe(false);
    expect(createAgentSchema.safeParse({ ...base, defaultPrompt: '  Resuma.  ' }).success).toBe(true);
  });

  it('não exige defaultPrompt para webhook nem sem trigger, mas aceita se vier', () => {
    expect(createAgentSchema.safeParse({ name: 'A', instructions: 'B', trigger: webhook }).success).toBe(true);
    expect(createAgentSchema.safeParse({ name: 'A', instructions: 'B' }).success).toBe(true);
    expect(createAgentSchema.safeParse({ name: 'A', instructions: 'B', defaultPrompt: 'x' }).success).toBe(true);
  });

  it('limita o prompt padrão a 10 000 caracteres', () => {
    const body = { name: 'A', instructions: 'B', defaultPrompt: 'a'.repeat(10_001) };
    expect(createAgentSchema.safeParse(body).success).toBe(false);
  });

  it('permite atualizar o defaultPrompt, inclusive limpar com null', () => {
    expect(updateAgentSchema.safeParse({ defaultPrompt: 'Novo' }).success).toBe(true);
    expect(updateAgentSchema.safeParse({ defaultPrompt: null }).success).toBe(true);
    expect(updateAgentSchema.safeParse({ defaultPrompt: '' }).success).toBe(false);
  });

  it('runAgentSchema aceita corpo sem input (agentes cron)', () => {
    expect(runAgentSchema.safeParse({}).success).toBe(true);
  });

  it('aceita allowedTools (lista de ids) na criação e na edição e recusa formatos inválidos', () => {
    const base = { name: 'Agente', instructions: 'Faça' };

    const created = createAgentSchema.safeParse({ ...base, allowedTools: ['  get_temperature  '] });
    expect(created.success && created.data.allowedTools).toEqual(['get_temperature']);
    expect(createAgentSchema.safeParse({ ...base, allowedTools: [] }).success).toBe(true);
    expect(updateAgentSchema.safeParse({ allowedTools: [] }).success).toBe(true);

    expect(createAgentSchema.safeParse({ ...base, allowedTools: 'get_temperature' }).success).toBe(false);
    expect(createAgentSchema.safeParse({ ...base, allowedTools: [''] }).success).toBe(false);
    expect(createAgentSchema.safeParse({ ...base, allowedTools: [1] }).success).toBe(false);
    expect(createAgentSchema.safeParse({ ...base, allowedTools: Array(51).fill('a') }).success).toBe(false);
  });
});
