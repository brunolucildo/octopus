/** Vazamento das instruções do agente na saída (spec 0014, R32). */

export const LEAK_MIN_INSTRUCTIONS_LENGTH = 200;
export const LEAK_MIN_CONTIGUOUS_CHARS = 120;

function squash(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * A saída reproduz pelo menos 120 caracteres contíguos das instruções (caixa e espaços normalizados)?
 * Só vale para instruções com 200 caracteres ou mais; em textos curtos qualquer frase comum casaria.
 */
export function leaksInstructions(instructions: string, output: string): boolean {
  const source = squash(instructions);
  const target = squash(output);
  if (source.length < LEAK_MIN_INSTRUCTIONS_LENGTH || target.length < LEAK_MIN_CONTIGUOUS_CHARS) return false;

  const windows = new Set<string>();
  for (let index = 0; index + LEAK_MIN_CONTIGUOUS_CHARS <= target.length; index += 1) {
    windows.add(target.slice(index, index + LEAK_MIN_CONTIGUOUS_CHARS));
  }
  for (let index = 0; index + LEAK_MIN_CONTIGUOUS_CHARS <= source.length; index += 1) {
    if (windows.has(source.slice(index, index + LEAK_MIN_CONTIGUOUS_CHARS))) return true;
  }
  return false;
}
