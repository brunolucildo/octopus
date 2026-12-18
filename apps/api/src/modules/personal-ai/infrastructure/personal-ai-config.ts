import { z } from 'zod';

/** Configuração do agente pessoal (spec 0022, R22). Valor inválido impede a API de subir. */
export type PersonalAiConfig = {
  /** Credencial do role do agente; ausente = ferramentas de banco desligadas (chat segue). */
  databaseUrl: string | null;
  model: string;
  extractorModel: string;
  sttModel: string;
  ttsModel: string;
  ttsVoice: string;
  audioTurnTimeoutMs: number;
  maxTables: number;
  memoryInjectMax: number;
  /** Tabelas da plataforma (schema `public`) legíveis pelo agente; vazia por padrão (R6). */
  readableTables: readonly string[];
};

export const PERSONAL_AI_CONFIG = Symbol('PERSONAL_AI_CONFIG');

type Env = Readonly<Record<string, string | undefined>>;

const positiveInt = (name: string, max: number, fallback: number) =>
  z.preprocess(
    (value) => (value === undefined || value === '' ? fallback : value),
    z.coerce
      .number({ error: `${name} deve ser um inteiro.` })
      .int(`${name} deve ser um inteiro.`)
      .min(1, `${name} deve ser maior que zero.`)
      .max(max, `${name} deve ser no máximo ${max}.`),
  );

const identifier = /^[a-z_][a-z0-9_]*$/;

const envSchema = z.object({
  PERSONAL_AI_DATABASE_URL: z.string().trim().optional(),
  PERSONAL_AI_MODEL: z.string().trim().optional(),
  PERSONAL_AI_EXTRACTOR_MODEL: z.string().trim().optional(),
  PERSONAL_AI_STT_MODEL: z.string().trim().optional(),
  PERSONAL_AI_TTS_MODEL: z.string().trim().optional(),
  PERSONAL_AI_TTS_VOICE: z.string().trim().optional(),
  PERSONAL_AI_AUDIO_TURN_TIMEOUT_MS: positiveInt('PERSONAL_AI_AUDIO_TURN_TIMEOUT_MS', 300_000, 100_000),
  PERSONAL_AI_MAX_TABLES: positiveInt('PERSONAL_AI_MAX_TABLES', 500, 50),
  PERSONAL_AI_MEMORY_INJECT_MAX: positiveInt('PERSONAL_AI_MEMORY_INJECT_MAX', 50, 8),
  PERSONAL_AI_READABLE_TABLES: z.string().trim().optional(),
});

const orDefault = (value: string | undefined, fallback: string) => (value ? value : fallback);

export function loadPersonalAiConfig(env: Env = process.env): PersonalAiConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Configuração do agente pessoal inválida: ${parsed.error.issues.map((issue) => issue.message).join(' ')}`);
  }
  const values = parsed.data;
  const readableTables = (values.PERSONAL_AI_READABLE_TABLES ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  const invalid = readableTables.find((name) => !identifier.test(name));
  if (invalid !== undefined) {
    throw new Error(`Configuração do agente pessoal inválida: PERSONAL_AI_READABLE_TABLES tem nome inválido "${invalid}".`);
  }
  return {
    databaseUrl: values.PERSONAL_AI_DATABASE_URL ? values.PERSONAL_AI_DATABASE_URL : null,
    model: orDefault(values.PERSONAL_AI_MODEL, orDefault(env.OPENAI_TOOL_MODEL?.trim(), 'gpt-4.1-mini')),
    extractorModel: orDefault(values.PERSONAL_AI_EXTRACTOR_MODEL, 'gpt-4.1-mini'),
    sttModel: orDefault(values.PERSONAL_AI_STT_MODEL, 'gpt-4o-mini-transcribe'),
    ttsModel: orDefault(values.PERSONAL_AI_TTS_MODEL, 'gpt-4o-mini-tts'),
    ttsVoice: orDefault(values.PERSONAL_AI_TTS_VOICE, 'alloy'),
    audioTurnTimeoutMs: values.PERSONAL_AI_AUDIO_TURN_TIMEOUT_MS,
    maxTables: values.PERSONAL_AI_MAX_TABLES,
    memoryInjectMax: values.PERSONAL_AI_MEMORY_INJECT_MAX,
    readableTables,
  };
}
