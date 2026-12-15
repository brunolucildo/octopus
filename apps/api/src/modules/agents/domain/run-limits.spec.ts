import { DEFAULT_RUN_LIMITS, RunLimitsConfigError, estimateTokens, loadRunLimits } from './run-limits.js';

describe('loadRunLimits', () => {
  it('sem variáveis usa os padrões da spec 0014', () => {
    expect(loadRunLimits({})).toEqual(DEFAULT_RUN_LIMITS);
    expect(DEFAULT_RUN_LIMITS).toMatchObject({
      maxOutputTokens: 4096,
      maxInputTokens: 32_000,
      maxTotalTokens: 120_000,
      chainMaxTotalTokens: 300_000,
      chainMaxActiveMs: 180_000,
      timeoutMs: 60_000,
      maxConcurrentGlobal: 10,
      injectionAction: 'block',
      judgeMaxOutputTokens: 300,
      githubMaxConcurrentRuns: 3,
    });
  });

  it('lê os valores do ambiente', () => {
    const limits = loadRunLimits({
      RUN_MAX_OUTPUT_TOKENS: '2000',
      RUN_TIMEOUT_MS: '90000',
      GUARDRAIL_INJECTION_ACTION: 'flag',
      GUARDRAIL_JUDGE_MODEL: 'gpt-4.1-nano',
      GITHUB_MAX_CONCURRENT_RUNS: '5',
    });
    expect(limits).toMatchObject({
      maxOutputTokens: 2000,
      timeoutMs: 90_000,
      injectionAction: 'flag',
      judgeModel: 'gpt-4.1-nano',
      githubMaxConcurrentRuns: 5,
    });
  });

  it.each([
    ['RUN_TIMEOUT_MS', 'abc'],
    ['RUN_TIMEOUT_MS', '1000'],
    ['RUN_TIMEOUT_MS', '300001'],
    ['RUN_MAX_OUTPUT_TOKENS', '0'],
    ['RUN_MAX_OUTPUT_TOKENS', 'muitos'],
    ['RUN_MAX_INPUT_TOKENS', '-5'],
    ['RUN_MAX_CONCURRENT_GLOBAL', '1.5'],
    ['GITHUB_MAX_CONCURRENT_RUNS', '0'],
    ['GITHUB_MAX_CONCURRENT_RUNS', '101'],
    ['GUARDRAIL_INJECTION_ACTION', 'ignorar'],
  ])('%s=%s impede a API de subir, nomeando a variável', (name, value) => {
    expect(() => loadRunLimits({ [name]: value })).toThrow(RunLimitsConfigError);
    expect(() => loadRunLimits({ [name]: value })).toThrow(new RegExp(name));
  });
});

describe('estimateTokens', () => {
  it('estima 1 token a cada 3 caracteres, arredondando para cima', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abc')).toBe(1);
    expect(estimateTokens('abcd')).toBe(2);
  });
});
