import { RAG_SOURCE_NAME_MAX_LENGTH } from './limits.js';
import {
  buildVectorRecords,
  defaultTextSourceName,
  fileSourceName,
  fixFileNameEncoding,
  isSourceRecordId,
  sourcePrefix,
  toSource,
  vectorId,
} from './source.js';

describe('ids de vetor', () => {
  it('monta o id e o prefixo da fonte', () => {
    expect(vectorId('abc', 3)).toBe('abc#3');
    expect(sourcePrefix('abc')).toBe('abc#');
    expect(isSourceRecordId('abc#0')).toBe(true);
    expect(isSourceRecordId('abc#10')).toBe(false);
    expect(isSourceRecordId('abc#1')).toBe(false);
  });
});

describe('buildVectorRecords', () => {
  const createdAt = new Date('2026-12-14T12:00:00.000Z');
  const chunks = [0, 1, 2].map((index) => ({ index, text: `trecho ${index}` }));
  const embeddings = [[1], [2], [3]];

  it('grava o trecho #0 por último e põe os metadados da fonte em todos', () => {
    const records = buildVectorRecords({
      sourceId: 'src',
      name: 'Manual',
      type: 'md',
      characters: 21,
      createdAt,
      chunks,
      embeddings,
    });
    expect(records.map((record) => record.id)).toEqual(['src#1', 'src#2', 'src#0']);
    expect(records[2]!.values).toEqual([1]);
    expect(records[0]!.metadata).toEqual({
      sourceId: 'src',
      sourceName: 'Manual',
      sourceType: 'md',
      chunkIndex: 1,
      chunkCount: 3,
      characters: 21,
      createdAt: '2026-12-14T12:00:00.000Z',
      text: 'trecho 1',
    });
  });

  it('converte os metadados em Source', () => {
    const [first] = buildVectorRecords({
      sourceId: 'src',
      name: 'Manual',
      type: 'pdf',
      characters: 21,
      createdAt,
      chunks: [chunks[0]!],
      embeddings: [[1]],
    });
    expect(toSource(first!.metadata)).toEqual({
      id: 'src',
      name: 'Manual',
      type: 'pdf',
      chunkCount: 1,
      characters: 21,
      createdAt,
    });
  });
});

describe('nomes de fonte', () => {
  it('nome padrão do texto colado traz data e hora', () => {
    expect(defaultTextSourceName(new Date(2026, 11, 14, 9, 5))).toMatch(/^Texto colado em 14\/12\/2026,? 09:05$/);
  });

  it('usa só o nome-base do arquivo, sem caminho nem caracteres de controle', () => {
    expect(fileSourceName('../../relatorio.pdf')).toBe('relatorio.pdf');
    expect(fileSourceName('C:\\docs\\manual\u0000.txt')).toBe('manual.txt');
  });

  it('limita o tamanho do nome', () => {
    expect(fileSourceName(`${'a'.repeat(300)}.txt`)).toHaveLength(RAG_SOURCE_NAME_MAX_LENGTH);
  });

  it('corrige o mojibake latin1 do multer e preserva nomes já corretos', () => {
    const mojibake = Buffer.from('relatório.pdf', 'utf8').toString('latin1');
    expect(fixFileNameEncoding(mojibake)).toBe('relatório.pdf');
    expect(fixFileNameEncoding('relatório.pdf')).toBe('relatório.pdf');
    expect(fixFileNameEncoding('日本語.txt')).toBe('日本語.txt');
    expect(fixFileNameEncoding('caf\u00e9')).toBe('caf\u00e9');
  });
});
