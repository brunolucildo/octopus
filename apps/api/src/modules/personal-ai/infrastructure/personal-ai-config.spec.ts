import { describe, expect, it } from 'vitest';
import { loadPersonalAiConfig } from './personal-ai-config.js';

describe('loadPersonalAiConfig', () => {
  it('usa os padrões da spec', () => {
    const config = loadPersonalAiConfig({});
    expect(config).toMatchObject({
      databaseUrl: null,
      sttModel: 'gpt-4o-mini-transcribe',
      ttsModel: 'gpt-4o-mini-tts',
      ttsVoice: 'alloy',
      audioTurnTimeoutMs: 100_000,
      maxTables: 50,
      memoryInjectMax: 8,
      readableTables: [],
    });
  });

  it('lê valores válidos e a allowlist de leitura', () => {
    const config = loadPersonalAiConfig({
      PERSONAL_AI_DATABASE_URL: 'postgresql://x',
      PERSONAL_AI_MAX_TABLES: '10',
      PERSONAL_AI_READABLE_TABLES: 'notas, rag_fontes',
    });
    expect(config.databaseUrl).toBe('postgresql://x');
    expect(config.maxTables).toBe(10);
    expect(config.readableTables).toEqual(['notas', 'rag_fontes']);
  });

  it.each([
    ['PERSONAL_AI_MAX_TABLES', '0'],
    ['PERSONAL_AI_MAX_TABLES', 'muitas'],
    ['PERSONAL_AI_AUDIO_TURN_TIMEOUT_MS', '-1'],
    ['PERSONAL_AI_READABLE_TABLES', 'public.users'],
  ])('recusa %s=%s', (name, value) => {
    expect(() => loadPersonalAiConfig({ [name]: value })).toThrow(/agente pessoal/);
  });
});
