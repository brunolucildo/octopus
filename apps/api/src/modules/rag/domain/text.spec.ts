import { SourceTooLargeError } from './errors.js';
import { RAG_CHUNK_OVERLAP, RAG_CHUNK_SIZE, RAG_MAX_CHUNKS_PER_SOURCE, RAG_TEXT_MAX_CHARS } from './limits.js';
import { buildChunks, chunkText, normalizeText } from './text.js';

const paragraph = (n: number) => `Parágrafo ${n}: ${'palavra '.repeat(30).trim()}.`;

describe('normalizeText', () => {
  it('unifica quebras de linha, reduz espaços e linhas vazias e tira BOM e controles', () => {
    const raw = '\uFEFF  Olá   mundo \r\n\r\n\r\n\r\nSegunda\tlinha\u0000 \r fim  ';
    expect(normalizeText(raw)).toBe('Olá mundo\n\nSegunda linha\nfim');
  });

  it('devolve vazio para texto só com espaços', () => {
    expect(normalizeText(' \n\t \r\n ')).toBe('');
  });
});

describe('chunkText', () => {
  const text = Array.from({ length: 40 }, (_, i) => paragraph(i)).join('\n\n');

  it('respeita o tamanho máximo, preserva a ordem e nunca gera trecho vazio', () => {
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(1);
    chunks.forEach((chunk, position) => {
      expect(chunk.index).toBe(position);
      expect(chunk.text.length).toBeGreaterThan(0);
      expect(chunk.text.length).toBeLessThanOrEqual(RAG_CHUNK_SIZE);
      expect(chunk.text).toBe(chunk.text.trim());
    });
  });

  it('é determinística', () => {
    expect(chunkText(text)).toEqual(chunkText(text));
  });

  it('sobrepõe trechos consecutivos em até RAG_CHUNK_OVERLAP caracteres', () => {
    const chunks = chunkText(text);
    for (let i = 0; i < chunks.length - 1; i += 1) {
      const current = chunks[i]!.text;
      const next = chunks[i + 1]!.text;
      const head = next.slice(0, 15);
      const at = current.lastIndexOf(head);
      // O começo do próximo trecho aparece no fim do atual, dentro da janela de sobreposição.
      expect(at).toBeGreaterThanOrEqual(0);
      expect(current.length - at).toBeLessThanOrEqual(RAG_CHUNK_OVERLAP);
    }
  });

  it('prefere quebrar em parágrafo quando cabe', () => {
    const chunks = chunkText(`${'a'.repeat(300)}\n\n${'b'.repeat(300)}`);
    expect(chunks[0]!.text).toBe('a'.repeat(300));
  });

  it('corta no limite quando não há onde quebrar', () => {
    const chunks = chunkText('x'.repeat(RAG_CHUNK_SIZE * 2 + 10));
    expect(chunks[0]!.text).toHaveLength(RAG_CHUNK_SIZE);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
  });

  it('nunca parte um emoji ao meio (sem substitutos soltos)', () => {
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    for (const prefix of ['', 'a', 'ab', 'abc']) {
      const chunks = chunkText(`${prefix}${'😀'.repeat(900)}`);
      expect(chunks.length).toBeGreaterThan(2);
      for (const chunk of chunks) {
        expect(lone.test(chunk.text)).toBe(false);
        expect(chunk.text.length).toBeLessThanOrEqual(RAG_CHUNK_SIZE);
      }
    }
  });

  it('um texto curto vira um único trecho e texto vazio não gera nenhum', () => {
    expect(chunkText('curto')).toEqual([{ index: 0, text: 'curto' }]);
    expect(chunkText('')).toEqual([]);
  });

  it('cobre todo o conteúdo: toda palavra do texto aparece em algum trecho', () => {
    const joined = chunkText(text)
      .map((chunk) => chunk.text)
      .join(' ');
    for (const n of [0, 13, 39]) expect(joined).toContain(`Parágrafo ${n}:`);
  });
});

describe('buildChunks', () => {
  it('aceita o texto no limite de caracteres e recusa com um caractere a mais', () => {
    expect(() => buildChunks('a'.repeat(RAG_TEXT_MAX_CHARS))).not.toThrow();
    expect(() => buildChunks('a'.repeat(RAG_TEXT_MAX_CHARS + 1))).toThrow(SourceTooLargeError);
  });

  it('o texto máximo cabe no limite de trechos', () => {
    const { chunks } = buildChunks('a'.repeat(RAG_TEXT_MAX_CHARS));
    expect(chunks.length).toBeLessThanOrEqual(RAG_MAX_CHUNKS_PER_SOURCE);
  });

  it('recusa, sem truncar, texto que gera trechos demais', () => {
    const { chunks } = buildChunks(Array.from({ length: 20 }, (_, i) => paragraph(i)).join('\n\n'));
    const limit = { maxChars: RAG_TEXT_MAX_CHARS, maxChunks: chunks.length };
    expect(() => buildChunks(Array.from({ length: 20 }, (_, i) => paragraph(i)).join('\n\n'), limit)).not.toThrow();
    expect(() =>
      buildChunks(Array.from({ length: 20 }, (_, i) => paragraph(i)).join('\n\n'), { ...limit, maxChunks: chunks.length - 1 }),
    ).toThrow(SourceTooLargeError);
  });

  it('devolve o texto normalizado', () => {
    expect(buildChunks('  a   b\r\nc ').text).toBe('a b\nc');
  });
});
