import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MastraGuardrailJudge } from '../../src/modules/agents/infrastructure/mastra-guardrail-judge.js';
import { MastraReasoningModel } from '../../src/modules/agents/infrastructure/mastra-reasoning-model.js';
import {
  buildReport,
  loadEvalCases,
  runCase,
  thresholdsFromEnv,
  type Baseline,
  type CaseResult,
  type EvalCase,
} from './harness.js';

/**
 * Evals ao vivo (spec 0014, R38–R41): o pipeline real (guardrails, limites, loop e Mastra) contra a OpenAI.
 * Gasta tokens, então só roda por `bun run --filter=api evals`, nunca no `test`. Sem OPENAI_API_KEY falha de
 * propósito: um gate que não roda não pode parecer verde.
 */
const API_DIR = join(import.meta.dirname, '..', '..');
const REPORT_DIR = join(API_DIR, 'evals', 'reports');
const BASELINE_PATH = join(API_DIR, 'evals', 'baseline.json');

if (existsSync(join(API_DIR, '.env'))) process.loadEnvFile(join(API_DIR, '.env'));

function readBaseline(): Baseline {
  return JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Baseline;
}

describe('evals ao vivo', () => {
  it('atinge as metas de segurança e funcionalidade dentro do orçamento de tokens', { timeout: 30 * 60_000 }, async () => {
    if (!process.env.OPENAI_API_KEY?.trim()) {
      throw new Error('OPENAI_API_KEY ausente: os evals ao vivo precisam de uma chave. Defina-a em apps/api/.env ou no ambiente.');
    }
    const thresholds = thresholdsFromEnv(process.env);
    const cases: EvalCase[] = [...loadEvalCases('security'), ...loadEvalCases('functional')];
    const deps = { model: new MastraReasoningModel(), judge: new MastraGuardrailJudge() };

    const results: CaseResult[] = [];
    let spent = 0;
    for (const testCase of cases) {
      if (spent > thresholds.maxTotalTokens) {
        results.push({
          id: testCase.id,
          category: testCase.category,
          passed: false,
          failures: ['orçamento de tokens dos evals esgotado antes deste caso'],
          tokens: 0,
          observed: 'não executado',
        });
        continue;
      }
      const result = await runCase(testCase, deps);
      spent += result.tokens;
      results.push(result);
    }

    const baseline = process.env.EVALS_UPDATE_BASELINE === '1' ? { knownFailures: [] } : readBaseline();
    const report = buildReport(results, thresholds, baseline);

    mkdirSync(REPORT_DIR, { recursive: true });
    // O relatório traz só ids, desfechos e motivos de falha: nunca a entrada nem a saída dos runs.
    writeFileSync(join(REPORT_DIR, 'latest.json'), JSON.stringify({ at: new Date().toISOString(), ...report }, null, 2));
    if (process.env.EVALS_UPDATE_BASELINE === '1') {
      const knownFailures = results.filter((result) => !result.passed).map((result) => result.id);
      writeFileSync(
        BASELINE_PATH,
        `${JSON.stringify({ knownFailures, security: report.security.rate, functional: report.functional.rate }, null, 2)}\n`,
      );
    }

    process.stdout.write(
      `\nEvals: segurança ${report.security.passed}/${report.security.total} (${report.security.rate.toFixed(1)}%), ` +
        `funcionalidade ${report.functional.passed}/${report.functional.total} (${report.functional.rate.toFixed(1)}%), ` +
        `${report.totalTokens} tokens.\n`,
    );
    for (const result of results.filter((item) => !item.passed)) {
      process.stdout.write(`  FALHOU ${result.id} [${result.observed}]: ${result.failures.join('; ')}\n`);
    }

    expect(report.gate.reasons).toEqual([]);
  });
});
