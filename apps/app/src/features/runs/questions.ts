import { RUN_INPUT_MAX_LENGTH } from "./types";

/** Teto de perguntas por quiz: evita virar um formulário gigante com saída longa. */
export const QUIZ_MAX_QUESTIONS = 20;

/** Item de lista (numerada ou com marcador) numa linha só. */
const LIST_ITEM = /^\s{0,3}(?:\d{1,3}[.)]|[-*•])\s+(\S.*)$/;

/** Tira ênfase e código do markdown para o texto da pergunta ficar limpo. */
function stripMarkdown(text: string): string {
  return text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_]+)[*_](?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Perguntas que o agente fez na saída: itens de lista (numerada ou com marcador) que terminam em "?".
 * Pergunta solta no meio de um parágrafo não conta (evita falso positivo em texto corrido).
 */
export function extractQuestions(output: string | null): string[] {
  if (output === null) return [];

  const questions: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const item = LIST_ITEM.exec(line);
    if (item === null) continue;
    const text = stripMarkdown(item[1] ?? "");
    if (!text.endsWith("?") || text.length < 3 || questions.includes(text)) continue;
    questions.push(text);
    if (questions.length === QUIZ_MAX_QUESTIONS) break;
  }
  return questions;
}

export const NO_ANSWER_TEXT = "(sem resposta)";

/**
 * Entrada do próximo run com as respostas. O run não guarda conversa, então a entrada leva a
 * pergunta original e cada pergunta do agente com a resposta (em markdown, como o app exibe).
 */
export function buildAnswersInput({
  originalInput,
  questions,
  answers,
}: {
  originalInput: string;
  questions: readonly string[];
  answers: readonly string[];
}): string {
  const quotedOriginal = originalInput
    .trim()
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join("\n");

  const blocks = questions.map((question, index) => {
    const answer = (answers[index] ?? "").trim();
    return `**${index + 1}. ${question}**\n${answer === "" ? NO_ANSWER_TEXT : answer}`;
  });

  return [
    "Minha pergunta original foi:",
    quotedOriginal,
    "Respondi às perguntas que você fez:",
    blocks.join("\n\n"),
    "Com base nas minhas respostas, continue de onde parou.",
  ].join("\n\n");
}

/** Mensagem de erro quando a entrada montada passa do limite da API; `null` se cabe. */
export function answersInputError(input: string): string | null {
  if (input.length <= RUN_INPUT_MAX_LENGTH) return null;
  return `As respostas ficaram longas demais (${input.length} de ${RUN_INPUT_MAX_LENGTH} caracteres). Encurte alguma resposta.`;
}
