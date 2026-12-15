import { SourceTooLargeError } from './errors.js';
import {
  RAG_CHUNK_OVERLAP,
  RAG_CHUNK_SIZE,
  RAG_MAX_CHUNKS_PER_SOURCE,
  RAG_TEXT_MAX_CHARS,
} from './limits.js';

export type Chunk = { index: number; text: string };

/** Remove caracteres de controle; com `keepWhitespace`, preserva tab (0x09), quebra de linha (0x0A) e CR (0x0D). */
export function stripControlChars(text: string, keepWhitespace: boolean): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const isControl = code < 0x20 || code === 0x7f;
    const isWhitespace = code === 0x09 || code === 0x0a || code === 0x0d;
    if (!isControl || (keepWhitespace && isWhitespace)) out += char;
  }
  return out;
}

/**
 * Unifica quebras de linha, tira BOM e caracteres de controle, reduz espaços repetidos e linhas vazias
 * consecutivas. Não altera o sentido do texto.
 */
export function normalizeText(raw: string): string {
  return stripControlChars(raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n'), true)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Do ponto de quebra mais "natural" para o menos: parágrafo, linha, fim de frase, espaço.
const BREAKS = ['\n\n', '\n', '. ', '! ', '? ', '; ', ' '];

function findCut(text: string, start: number, size: number): number {
  const end = Math.min(start + size, text.length);
  if (end >= text.length) return text.length;

  const minCut = start + Math.floor(size / 2);
  const window = text.slice(start, end + 1);
  for (const separator of BREAKS) {
    const position = window.lastIndexOf(separator);
    if (position === -1) continue;
    const cut = start + position + (separator === ' ' || separator === '\n' || separator === '\n\n' ? 0 : 1);
    if (cut >= minCut && cut <= end) return cut;
  }
  return end;
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** Recua o corte quando ele cairia entre as duas metades de um caractere fora do plano básico. */
function avoidSplittingPair(text: string, cut: number, start: number): number {
  return cut < text.length && cut - 1 > start && isHighSurrogate(text.charCodeAt(cut - 1)) ? cut - 1 : cut;
}

/**
 * Divide o texto em trechos de até `size` caracteres, com `overlap` de sobreposição, preferindo quebrar em
 * parágrafo, linha, frase ou espaço. Pura e determinística; nunca devolve trecho vazio.
 */
export function chunkText(text: string, size = RAG_CHUNK_SIZE, overlap = RAG_CHUNK_OVERLAP): Chunk[] {
  const chunks: Chunk[] = [];
  let start = 0;

  while (start < text.length) {
    const cut = avoidSplittingPair(text, findCut(text, start, size), start);
    const piece = text.slice(start, cut).trim();
    if (piece !== '') chunks.push({ index: chunks.length, text: piece });
    if (cut >= text.length) break;

    let next = cut - overlap;
    if (next <= start) next = cut;
    // Não começa o próximo trecho no meio de um par substituto (emoji etc.).
    else if (isLowSurrogate(text.charCodeAt(next))) next -= 1;
    // Evita começar o trecho seguinte no meio de uma palavra.
    if (next > start && !/\s/.test(text.charAt(next - 1))) {
      const boundary = text.slice(next, cut).search(/\s/);
      if (boundary !== -1) next += boundary + 1;
    }
    start = next;
  }
  return chunks;
}

export type SourceLimits = { maxChars: number; maxChunks: number };

const DEFAULT_LIMITS: SourceLimits = { maxChars: RAG_TEXT_MAX_CHARS, maxChunks: RAG_MAX_CHUNKS_PER_SOURCE };

/** Normaliza e divide; recusa (sem truncar) texto acima dos limites de caracteres ou de trechos. */
export function buildChunks(raw: string, limits: SourceLimits = DEFAULT_LIMITS): { text: string; chunks: Chunk[] } {
  const text = normalizeText(raw);
  if (text.length > limits.maxChars) {
    throw new SourceTooLargeError(
      `O texto passa de ${limits.maxChars.toLocaleString('pt-BR')} caracteres. Divida em partes menores.`,
    );
  }
  const chunks = chunkText(text);
  if (chunks.length > limits.maxChunks) {
    throw new SourceTooLargeError(`O texto geraria mais de ${limits.maxChunks} trechos. Divida em partes menores.`);
  }
  return { text, chunks };
}
