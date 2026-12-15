import { ToolExecutionError } from './errors.js';
import { redactSecrets } from './run-failure.js';
import { STEP_TEXT_MAX_LENGTH } from './run.js';

/** Corta o texto em `max` caracteres, terminando em `…` quando houve corte. */
export function clipText(text: string, max: number = STEP_TEXT_MAX_LENGTH): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Texto que pode ser gravado num passo e devolvido ao modelo: sem chave/token e com tamanho limitado. */
export function sanitizeStepText(text: string): string {
  return clipText(redactSecrets(text));
}

function stringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? 'null';
  } catch {
    return '[valor não serializável]';
  }
}

/** Serializa um valor qualquer (entrada ou resultado de tool) para texto seguro de gravar. */
export function serializeForStep(value: unknown): string {
  return sanitizeStepText(stringify(value));
}

/** Resultado de tool para o modelo: sem chave/token e cortado em `max` (tools com `maxResultChars`, spec 0015). */
export function serializeForModel(value: unknown, max: number): string {
  return clipText(redactSecrets(stringify(value)), max);
}

/**
 * Entrada de tool como o operador a revê (spec 0013): JSON sem segredo, **sem corte**. Só é revisável se couber
 * inteira no limite de texto de passo; do contrário o passo gravaria uma versão cortada do que a tool receberia.
 */
export function serializeForReview(value: unknown): { text: string; reviewable: boolean } {
  const text = redactSecrets(stringify(value));
  return { text, reviewable: text.length <= STEP_TEXT_MAX_LENGTH };
}

/** Mensagem de falha de uma tool para o modelo: só `ToolExecutionError` expõe a própria mensagem (sem detalhe técnico). */
export function describeToolFailure(error: unknown, toolId: string): string {
  const message =
    error instanceof ToolExecutionError && error.message.trim() !== ''
      ? error.message
      : `Falha ao executar a tool "${toolId}".`;
  return sanitizeStepText(message);
}
