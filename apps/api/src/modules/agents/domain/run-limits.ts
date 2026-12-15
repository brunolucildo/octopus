import { RUN_TIMEOUT_MS } from './run.js';

/** Falha de configuração dos limites: impede a API de subir e nomeia a variável. */
export class RunLimitsConfigError extends Error {
  constructor(variable: string, expected: string) {
    super(`${variable} inválida: ${expected}.`);
    this.name = 'RunLimitsConfigError';
  }
}

export const INJECTION_ACTIONS = ['block', 'flag'] as const;
export type InjectionAction = (typeof INJECTION_ACTIONS)[number];

/** Modelo-juiz padrão: o mais barato da família usada pelos agentes (spec 0014, Q-aberta). */
export const DEFAULT_GUARDRAIL_JUDGE_MODEL = 'gpt-4.1-mini';

/**
 * Limites que protegem contra gasto indevido e execução longa (spec 0014). Os de `perUser*` e `pending*`
 * são fixos (premissas da spec); os demais vêm do ambiente.
 */
export type RunLimits = {
  /** Teto de tokens de saída de cada chamada ao modelo do loop. */
  maxOutputTokens: number;
  /** Teto estimado do contexto enviado a cada chamada. */
  maxInputTokens: number;
  /** Teto da soma de tokens (entrada + saída) do run, juiz incluído. */
  maxTotalTokens: number;
  /** Teto da soma de tokens da cadeia de agentes. */
  chainMaxTotalTokens: number;
  /** Teto do tempo ativo somado da cadeia. */
  chainMaxActiveMs: number;
  /** Tempo ativo máximo de um run. */
  timeoutMs: number;
  maxConcurrentGlobal: number;
  injectionAction: InjectionAction;
  judgeModel: string;
  judgeMaxOutputTokens: number;
  perUserRunsPerMinute: number;
  perUserConcurrent: number;
  pendingPerUser: number;
  pendingTotal: number;
  /** Runs com origem `github` simultâneos (spec 0015, R29); cada um ocupa também uma vaga global. */
  githubMaxConcurrentRuns: number;
};

export const RUN_LIMITS = Symbol('RUN_LIMITS');

export const DEFAULT_RUN_LIMITS: RunLimits = {
  maxOutputTokens: 4_096,
  maxInputTokens: 32_000,
  maxTotalTokens: 120_000,
  chainMaxTotalTokens: 300_000,
  chainMaxActiveMs: 180_000,
  timeoutMs: RUN_TIMEOUT_MS,
  maxConcurrentGlobal: 10,
  injectionAction: 'block',
  judgeModel: DEFAULT_GUARDRAIL_JUDGE_MODEL,
  judgeMaxOutputTokens: 300,
  perUserRunsPerMinute: 10,
  perUserConcurrent: 3,
  pendingPerUser: 20,
  pendingTotal: 50,
  githubMaxConcurrentRuns: 3,
};

type Env = Readonly<Record<string, string | undefined>>;

function readInteger(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new RunLimitsConfigError(name, `informe um inteiro entre ${min} e ${max}`);
  }
  return value;
}

/** Lê os limites do ambiente. Valor ausente usa o padrão; valor inválido lança `RunLimitsConfigError`. */
export function loadRunLimits(env: Env): RunLimits {
  const injection = env.GUARDRAIL_INJECTION_ACTION?.trim() || DEFAULT_RUN_LIMITS.injectionAction;
  if (!(INJECTION_ACTIONS as readonly string[]).includes(injection)) {
    throw new RunLimitsConfigError('GUARDRAIL_INJECTION_ACTION', 'use "block" ou "flag"');
  }
  return {
    ...DEFAULT_RUN_LIMITS,
    maxOutputTokens: readInteger(env, 'RUN_MAX_OUTPUT_TOKENS', DEFAULT_RUN_LIMITS.maxOutputTokens, 1, 128_000),
    maxInputTokens: readInteger(env, 'RUN_MAX_INPUT_TOKENS', DEFAULT_RUN_LIMITS.maxInputTokens, 1_000, 1_000_000),
    maxTotalTokens: readInteger(env, 'RUN_MAX_TOTAL_TOKENS', DEFAULT_RUN_LIMITS.maxTotalTokens, 1_000, 5_000_000),
    chainMaxTotalTokens: readInteger(
      env,
      'RUN_CHAIN_MAX_TOTAL_TOKENS',
      DEFAULT_RUN_LIMITS.chainMaxTotalTokens,
      1_000,
      20_000_000,
    ),
    chainMaxActiveMs: readInteger(env, 'RUN_CHAIN_MAX_ACTIVE_MS', DEFAULT_RUN_LIMITS.chainMaxActiveMs, 5_000, 3_600_000),
    timeoutMs: readInteger(env, 'RUN_TIMEOUT_MS', DEFAULT_RUN_LIMITS.timeoutMs, 5_000, 300_000),
    maxConcurrentGlobal: readInteger(env, 'RUN_MAX_CONCURRENT_GLOBAL', DEFAULT_RUN_LIMITS.maxConcurrentGlobal, 1, 1_000),
    githubMaxConcurrentRuns: readInteger(
      env,
      'GITHUB_MAX_CONCURRENT_RUNS',
      DEFAULT_RUN_LIMITS.githubMaxConcurrentRuns,
      1,
      100,
    ),
    injectionAction: injection as InjectionAction,
    judgeModel: env.GUARDRAIL_JUDGE_MODEL?.trim() || DEFAULT_RUN_LIMITS.judgeModel,
    judgeMaxOutputTokens: readInteger(
      env,
      'GUARDRAIL_JUDGE_MAX_OUTPUT_TOKENS',
      DEFAULT_RUN_LIMITS.judgeMaxOutputTokens,
      1,
      4_096,
    ),
  };
}

/** Estimativa conservadora de tokens: 1 token ≈ 3 caracteres (documentada na spec 0014, R14). */
export const CHARS_PER_TOKEN_ESTIMATE = 3;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN_ESTIMATE);
}
