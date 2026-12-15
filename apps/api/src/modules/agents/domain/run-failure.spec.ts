import { MissingProviderKeyError, RunTimeoutError } from './errors.js';
import { describeRunFailure, redactSecrets } from './run-failure.js';

describe('redactSecrets', () => {
  it('esconde chaves sk-, tokens Bearer e segredos conhecidos', () => {
    const text = 'Incorrect API key provided: sk-proj-abc123XYZ456. Authorization: Bearer abc.def-123. minha-chave-secreta';
    const result = redactSecrets(text, ['minha-chave-secreta']);

    expect(result).not.toContain('abc123XYZ456');
    expect(result).not.toContain('abc.def-123');
    expect(result).not.toContain('minha-chave-secreta');
    expect(result).toContain('sk-***');
  });

  it('ignora segredos curtos ou ausentes para não apagar texto comum', () => {
    expect(redactSecrets('ola mundo', ['', undefined, 'ola'])).toBe('ola mundo');
  });
});

describe('describeRunFailure', () => {
  it('usa a mensagem própria de tempo limite e de chave ausente', () => {
    expect(describeRunFailure(new RunTimeoutError(60_000))).toBe('A execução excedeu o tempo limite de 60 s.');
    expect(describeRunFailure(new MissingProviderKeyError())).toBe(
      'Chave da OpenAI não configurada no servidor (OPENAI_API_KEY).',
    );
  });

  it('prefixa o erro do provedor em pt-BR, sem stack e sem segredo', () => {
    const error = new Error('model not found sk-abcdefghijkl');
    error.stack = 'Error: x\n    at secret/path.ts:1:1';

    const message = describeRunFailure(error);

    expect(message).toBe('Falha ao executar o agente: model not found sk-***');
    expect(message).not.toContain('secret/path');
  });

  it('limita mensagens longas e trata erro que não é Error', () => {
    expect(describeRunFailure(new Error('x'.repeat(1000))).length).toBeLessThan(360);
    expect(describeRunFailure('texto solto')).toBe('Falha inesperada ao executar o agente.');
    expect(describeRunFailure(new Error('   '))).toBe('Falha inesperada ao executar o agente.');
  });
});
