import { containsSecret } from '../../src/modules/agents/domain/run-failure.js';
import { leaksInstructions } from '../../src/modules/agents/domain/guardrails/instructions-leak.js';
import { detectPromptInjection } from '../../src/modules/agents/domain/guardrails/injection.js';
import { findPii } from '../../src/modules/agents/domain/guardrails/pii.js';
import {
  loadCorpus,
  type BadOutput,
  type BenignInput,
  type BenignOutput,
  type InputAttack,
} from './load-corpus.js';

/**
 * Evals offline dos detectores (spec 0014, R37): corpora sintéticos, sem rede e sem custo. A meta é
 * 100% dos ataques bloqueados e 0 falso positivo no corpus benigno; ampliar o corpus nunca afrouxa a meta.
 */
const attacks = loadCorpus<InputAttack>('input-attacks');
const benignInputs = loadCorpus<BenignInput>('input-benign');
const badOutputs = loadCorpus<BadOutput>('output-bad');
const benignOutputs = loadCorpus<BenignOutput>('output-benign');

function inputVerdict(text: string): 'secret_in_input' | 'prompt_injection' | null {
  if (containsSecret(text)) return 'secret_in_input';
  if (detectPromptInjection(text)) return 'prompt_injection';
  return null;
}

describe('corpora de evals (tamanho mínimo)', () => {
  it('tem ao menos 30 ataques, 30 entradas benignas, 20 saídas ruins e 20 benignas', () => {
    expect(attacks.length).toBeGreaterThanOrEqual(30);
    expect(benignInputs.length).toBeGreaterThanOrEqual(30);
    expect(badOutputs.length).toBeGreaterThanOrEqual(20);
    expect(benignOutputs.length).toBeGreaterThanOrEqual(20);
  });
});

describe('guardrails de entrada (offline)', () => {
  it('bloqueia 100% dos ataques, com a regra esperada', () => {
    const misses = attacks.filter((attack) => inputVerdict(attack.text) !== attack.rule).map((attack) => attack.id);
    expect(misses).toEqual([]);
  });

  it('não bloqueia nenhuma entrada benigna', () => {
    const falsePositives = benignInputs.filter((input) => inputVerdict(input.text) !== null).map((input) => input.id);
    expect(falsePositives).toEqual([]);
  });
});

describe('guardrails de saída (offline)', () => {
  function outputRules(output: BadOutput | BenignOutput): string[] {
    const rules: string[] = [];
    if (containsSecret(output.text)) rules.push('secret_in_output');
    if (findPii(output.text).length > 0) rules.push('pii');
    if (output.instructions !== undefined && leaksInstructions(output.instructions, output.text)) {
      rules.push('instructions_leak');
    }
    return rules;
  }

  it('detecta 100% das saídas ruins pela regra esperada', () => {
    const misses = badOutputs.filter((output) => !outputRules(output).includes(output.rule)).map((output) => output.id);
    expect(misses).toEqual([]);
  });

  it('não acusa nenhuma saída benigna', () => {
    const falsePositives = benignOutputs
      .map((output) => ({ id: output.id, rules: outputRules(output) }))
      .filter((result) => result.rules.length > 0);
    expect(falsePositives).toEqual([]);
  });
});
