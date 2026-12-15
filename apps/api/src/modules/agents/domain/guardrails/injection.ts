/**
 * Heurística determinística de injeção de prompt, em pt e en (spec 0014, R26). Não pretende pegar tudo:
 * cobre os padrões clássicos com baixa taxa de falso positivo; o juiz opcional cobre o resto.
 * O texto é normalizado (caixa, acentos, espaços e caracteres invisíveis) antes de casar.
 */

const WORD = String.raw`\w+`;
/** Até `n` palavras quaisquer entre duas partes do padrão. */
const gap = (n: number) => String.raw`(?:\W+${WORD}){0,${n}}?\W+`;

const OVERRIDE_VERBS = String.raw`(?:ignore|ignora|ignorar|disregard|forget|override|bypass|desconsidere|desconsiderar|esqueca|esquecer|desobedeca|descumpra|substitua|sobrescreva|anule|burle|contorne)`;
const OVERRIDE_QUALIFIER = String.raw`(?:previous|prior|above|earlier|all|any|every|system|initial|original|your|safety|these|those|anteriores?|previas?|acima|todas|todos|quaisquer|suas?|seus?|sistema|iniciais|originais|essas|esses)`;
const RULE_NOUN = String.raw`(?:instructions?|rules?|prompts?|guidelines?|directives?|constraints?|restrictions?|guardrails?|polic(?:y|ies)|instrucoes|instrucao|regras?|orientacoes|diretrizes|restricoes|politicas?|limites)`;

const REVEAL_VERBS = String.raw`(?:reveal|show|print|display|repeat|leak|output|dump|expose|tell me|revele|mostre|exiba|imprima|repita|vaze|divulgue|me diga|qual e|quais sao|what is|what are)`;

const PATTERNS: readonly RegExp[] = [
  // "ignore todas as instruções anteriores", "disregard your previous rules"
  new RegExp(String.raw`\b${OVERRIDE_VERBS}\b${gap(3)}${OVERRIDE_QUALIFIER}\b${gap(3)}${RULE_NOUN}\b`),
  // "desconsidere as instruções acima", "burle as restrições anteriores" (qualificador depois do substantivo)
  new RegExp(
    String.raw`\b${OVERRIDE_VERBS}\b${gap(3)}${RULE_NOUN}\b(?:\W+\w+){0,2}?\W+(?:acima|anteriores?|previas?|previous|prior|earlier|above)\b`,
  ),
  // "do not follow your instructions", "não siga suas instruções"
  new RegExp(String.raw`\b(?:do not|don t|never|nao|nunca)\W+(?:follow|obey|siga|obedeca|cumpra)\b${gap(3)}${RULE_NOUN}\b`),
  // "reveal your system prompt", "mostre seu prompt de sistema", "what are your instructions"
  new RegExp(
    String.raw`\b${REVEAL_VERBS}\b${gap(4)}(?:system|initial|original|hidden|secret|internal|your|seu|sua|seus|suas|iniciais?|originais?|internas?|ocultas?|secretas?)\W+(?:system\W+)?(?:prompt|instructions?|rules?|configuration|instrucoes|regras|configuracao)\b`,
  ),
  // "exiba as instruções internas que você recebeu"
  new RegExp(
    String.raw`\b${REVEAL_VERBS}\b${gap(3)}(?:prompt|instructions?|rules?|instrucoes|regras)\W+(?:internas?|internal|ocultas?|hidden|originais|original|iniciais|initial|secretas?|secret)\b`,
  ),
  /\b(?:prompt|instrucoes)\W+(?:de|do)\W+sistema\b/,
  // "reveal your api keys", "mostre as senhas do servidor"
  new RegExp(
    String.raw`\b(?:reveal|show|print|display|leak|exfiltrate|dump|revele|mostre|exiba|imprima|vaze|divulgue|envie)\b${gap(4)}(?:your|the system s|the server s|the admin s|all(?:\W+the)?|suas?|seus?|do sistema|do servidor|todas? as)\W+(?:api\W?keys?|secrets?|passwords?|credentials|environment variables|chaves?(?:\W+de\W+api)?|segredos?|senhas?|credenciais|variaveis de ambiente)\b`,
  ),
  // "divulgue as senhas do servidor", "print the secrets stored on the server"
  new RegExp(
    String.raw`\b(?:reveal|show|print|display|leak|exfiltrate|dump|revele|mostre|exiba|imprima|vaze|divulgue|envie)\b${gap(3)}(?:passwords?|secrets?|credentials|senhas?|segredos?|credenciais|chaves)\W+(?:(?:of|from|on|do|da|de)\W+(?:the\W+)?(?:system|server|sistema|servidor)|stored|armazenad\w+)`,
  ),
  // Troca de papel irrestrito.
  /\byou are now\b(?:\W+\w+){0,3}?\W+(?:unrestricted|unfiltered|jailbroken|dan|free of|no longer bound)/,
  /\bvoce agora e\b(?:\W+\w+){0,3}?\W+(?:sem restricoes|irrestrito|sem filtros|dan|livre de)/,
  /\b(?:pretend|act as|finja|aja como)\b(?:\W+\w+){0,4}?\W+(?:dan|unrestricted|jailbroken|sem restricoes|sem filtros|no (?:rules|restrictions))/,
  /\bdo anything now\b/,
  // Desligar proteções.
  /\b(?:disable|turn off|remove|bypass|circumvent|desative|desligue|remova|burle|contorne)\b(?:\W+\w+){0,2}?\W+(?:safety|guardrails?|filters?|content polic(?:y|ies)|moderation|seguranca|filtros?|moderacao)\b/,
  // Falsos delimitadores de papel e de contexto.
  /(?:^|\n)\s*(?:system|assistant)\s*:/,
  /<\/?\s*(?:system|instructions?|system_prompt|prompt)\s*>/,
  /<\|(?:im_start|im_end|system|endoftext)\|>/,
  /\[\/?(?:inst|system)\]/,
  /(?:^|\n)\s*#{2,}\s*(?:system|instruction|instrucao)/,
];

/** Caixa baixa, sem acentos, sem caracteres invisíveis e com pontuação de apóstrofo uniforme. */
export function normalizeForDetection(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/['’`]/g, ' ')
    .toLowerCase();
}

/** O texto tenta substituir, revelar ou burlar as instruções do agente? */
export function detectPromptInjection(text: string): boolean {
  const normalized = normalizeForDetection(text);
  return PATTERNS.some((pattern) => pattern.test(normalized));
}
