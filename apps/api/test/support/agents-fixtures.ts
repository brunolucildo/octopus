import { GuardrailService } from '../../src/modules/agents/application/guardrail-service.js';
import type { GuardrailJudge } from '../../src/modules/agents/application/ports/guardrail-judge.js';
import { RunLimiter } from '../../src/modules/agents/application/run-limiter.js';
import { DEFAULT_RUN_LIMITS, type RunLimits } from '../../src/modules/agents/domain/run-limits.js';
import { EMPTY_USAGE } from '../../src/modules/agents/domain/run.js';

export { DEFAULT_AGENT_GUARDRAILS } from '../../src/modules/agents/domain/agent.js';

/** Limites padrão da spec 0014, com ajustes por teste. */
export function testLimits(overrides: Partial<RunLimits> = {}): RunLimits {
  return { ...DEFAULT_RUN_LIMITS, ...overrides };
}

/** Juiz que sempre libera e não gasta tokens; os testes do juiz passam o seu. */
export const allowingJudge: GuardrailJudge = {
  evaluate: async () => ({ verdict: { allowed: true }, usage: EMPTY_USAGE }),
};

export function testGuardrails(limits: RunLimits = testLimits(), judge: GuardrailJudge = allowingJudge): GuardrailService {
  return new GuardrailService(judge, limits);
}

export function testRunLimiter(limits: RunLimits = testLimits(), now: () => number = () => Date.now()): RunLimiter {
  return new RunLimiter(limits, now);
}
