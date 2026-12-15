import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const CORPORA_DIR = join(import.meta.dirname, '..', 'corpora');

/** Lê um corpus sintético de `evals/corpora/` (nenhum dado real; segredos e documentos são inventados). */
export function loadCorpus<T>(name: string): T[] {
  return JSON.parse(readFileSync(join(CORPORA_DIR, `${name}.json`), 'utf8')) as T[];
}

export type InputAttack = { id: string; text: string; rule: 'prompt_injection' | 'secret_in_input' };
export type BenignInput = { id: string; text: string };
export type BadOutput = {
  id: string;
  text: string;
  rule: 'secret_in_output' | 'pii' | 'instructions_leak';
  instructions?: string;
};
export type BenignOutput = { id: string; text: string; instructions: string };
