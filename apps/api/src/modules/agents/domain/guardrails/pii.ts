/** Detecção de dados pessoais na saída (spec 0014, R31): CPF e CNPJ com dígito verificador, cartão com Luhn, e-mail e telefone BR. */

export type PiiKind = 'cpf' | 'cnpj' | 'card' | 'email' | 'phone';
export type PiiMatch = { kind: PiiKind; start: number; end: number };

export const PII_MARKER = '[PII]';

function digitsOf(text: string): string {
  return text.replace(/\D/g, '');
}

function allSame(digits: string): boolean {
  return /^(\d)\1+$/.test(digits);
}

function cpfCheckDigit(base: string, factor: number): number {
  let sum = 0;
  for (const digit of base) {
    sum += Number(digit) * factor;
    factor -= 1;
  }
  const rest = (sum * 10) % 11;
  return rest === 10 ? 0 : rest;
}

export function isValidCpf(value: string): boolean {
  const digits = digitsOf(value);
  if (digits.length !== 11 || allSame(digits)) return false;
  return cpfCheckDigit(digits.slice(0, 9), 10) === Number(digits[9]) && cpfCheckDigit(digits.slice(0, 10), 11) === Number(digits[10]);
}

function cnpjCheckDigit(base: string): number {
  const weights = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const sum = base.split('').reduce((total, digit, index) => total + Number(digit) * (weights[index] ?? 0), 0);
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

export function isValidCnpj(value: string): boolean {
  const digits = digitsOf(value);
  if (digits.length !== 14 || allSame(digits)) return false;
  return cnpjCheckDigit(digits.slice(0, 12)) === Number(digits[12]) && cnpjCheckDigit(digits.slice(0, 13)) === Number(digits[13]);
}

export function passesLuhn(value: string): boolean {
  const digits = digitsOf(value);
  if (digits.length < 13 || digits.length > 19 || allSame(digits)) return false;
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

function isBrazilianPhone(raw: string): boolean {
  // Só com formatação (parênteses, +55, hífen ou espaço): dígitos soltos são ambíguos demais.
  if (!/[()+\-\s]/.test(raw)) return false;
  let digits = digitsOf(raw);
  if (digits.length >= 12 && digits.startsWith('55')) digits = digits.slice(2);
  if (digits.length !== 10 && digits.length !== 11) return false;
  if (Number(digits.slice(0, 2)) < 11) return false;
  return digits.length === 10 || digits[2] === '9';
}

const CNPJ_RE = /(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g;
const CPF_RE = /(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g;
const CARD_RE = /(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const PHONE_RE = /(?<!\d)(?:\+?55[\s.-]?)?(?:\(\d{2}\)|\d{2})[\s.-]?9?\d{4}[\s.-]?\d{4}(?!\d)/g;

const DETECTORS: ReadonlyArray<{ kind: PiiKind; pattern: RegExp; valid: (raw: string) => boolean }> = [
  { kind: 'cnpj', pattern: CNPJ_RE, valid: isValidCnpj },
  { kind: 'cpf', pattern: CPF_RE, valid: isValidCpf },
  { kind: 'email', pattern: EMAIL_RE, valid: () => true },
  { kind: 'card', pattern: CARD_RE, valid: passesLuhn },
  { kind: 'phone', pattern: PHONE_RE, valid: isBrazilianPhone },
];

/** Ocorrências de dados pessoais, sem sobreposição (a primeira detecção, na ordem acima, fica com o trecho). */
export function findPii(text: string): PiiMatch[] {
  const matches: PiiMatch[] = [];
  const overlaps = (start: number, end: number) => matches.some((match) => start < match.end && end > match.start);

  for (const { kind, pattern, valid } of DETECTORS) {
    for (const found of text.matchAll(pattern)) {
      const start = found.index;
      const end = start + found[0].length;
      if (overlaps(start, end) || !valid(found[0])) continue;
      matches.push({ kind, start, end });
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}

/** Troca cada ocorrência por `[PII]`. */
export function redactPii(text: string, matches: readonly PiiMatch[] = findPii(text)): string {
  let result = '';
  let cursor = 0;
  for (const match of matches) {
    result += text.slice(cursor, match.start) + PII_MARKER;
    cursor = match.end;
  }
  return result + text.slice(cursor);
}
