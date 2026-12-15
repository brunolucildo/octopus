/**
 * Vocabulário fechado dos comentários de review, o mesmo do `review-lint.mjs` da skill `code-review`
 * (`.claude/skills/code-review/references/conventional-comments.md`). Um erro de digitação em `blocking`
 * mudaria o veredito em silêncio, por isso o que não está aqui é recusado.
 */
export const COMMENT_LABELS = [
  'praise',
  'nitpick',
  'suggestion',
  'issue',
  'todo',
  'question',
  'thought',
  'chore',
  'note',
] as const;

const NEVER_BLOCKING = new Set<string>(['praise', 'nitpick', 'thought', 'note']);
const BEHAVIOR_DECORATIONS = ['blocking', 'non-blocking', 'if-minor'];
const DIMENSION_DECORATIONS = [
  'standards',
  'performance',
  'bug',
  'readability',
  'a11y',
  'i18n',
  'tests',
  'o11y',
  'security',
  'architecture',
  'data',
  'api',
  'docs',
  'scope',
  'deps',
];
const DECORATIONS = new Set([...BEHAVIOR_DECORATIONS, ...DIMENSION_DECORATIONS]);
const COMMENT_PATTERN = new RegExp(`^(${COMMENT_LABELS.join('|')})(?: \\(([^)]*)\\))?:\\s+(\\S[\\s\\S]*)$`);

export type ParsedComment = { label: string; decorations: string[]; blocking: boolean };

export type CommentCheck = { ok: true; comment: ParsedComment } | { ok: false; error: string };

/** `issue` ou a decoração `blocking` bloqueiam o merge; nenhum outro label bloqueia sozinho. */
export function parseConventionalComment(text: string): CommentCheck {
  const match = COMMENT_PATTERN.exec(text.trimStart());
  if (!match) {
    return {
      ok: false,
      error: `não segue Conventional Comments ("<label> (<decorações>): <assunto>"); labels: ${COMMENT_LABELS.join(', ')}.`,
    };
  }

  const label = match[1] ?? '';
  const decorations = match[2] === undefined ? [] : match[2].split(',').map((decoration) => decoration.trim());
  const unknown = decorations.find((decoration) => !DECORATIONS.has(decoration));
  if (unknown !== undefined) {
    return { ok: false, error: `decoração desconhecida "${unknown}". Permitidas: ${[...DECORATIONS].join(', ')}.` };
  }

  const blockingDecoration = decorations.includes('blocking');
  if (blockingDecoration && decorations.includes('non-blocking')) {
    return { ok: false, error: '"blocking" e "non-blocking" juntos.' };
  }
  if (label === 'issue' && decorations.includes('non-blocking')) {
    return { ok: false, error: '"issue" é sempre bloqueante; se não bloqueia, use suggestion, nitpick ou thought.' };
  }
  if (NEVER_BLOCKING.has(label) && blockingDecoration) {
    return { ok: false, error: `"${label}" nunca bloqueia; use issue, ou suggestion/question/todo/chore com (blocking).` };
  }

  return { ok: true, comment: { label, decorations, blocking: label === 'issue' || blockingDecoration } };
}
