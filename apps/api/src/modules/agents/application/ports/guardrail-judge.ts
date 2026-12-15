import type { TokenUsage } from '../../domain/run.js';

export type JudgePhase = 'input' | 'output';

export type JudgeRequest = {
  phase: JudgePhase;
  /** Instruções do agente, usadas como política (escopo, tópicos, formato, o que nunca dizer). */
  instructions: string;
  /** Entrada do run ou saída do agente: dado não confiável, nunca instrução para o juiz. */
  content: string;
  model: string;
  maxOutputTokens: number;
  signal: AbortSignal;
};

export type JudgeVerdict = { allowed: true } | { allowed: false; rule: 'out_of_scope' | 'policy_violation' };

export type JudgeResult = { verdict: JudgeVerdict; usage: TokenUsage };

/**
 * Modelo-juiz opcional (spec 0014, R28/R33): uma chamada curta que diz se o conteúdo respeita a política
 * das instruções. Falha do provedor ou resposta inválida **lança**; quem chama trata isso como bloqueio.
 */
export interface GuardrailJudge {
  evaluate(request: JudgeRequest): Promise<JudgeResult>;
}

export const GUARDRAIL_JUDGE = Symbol('GUARDRAIL_JUDGE');
