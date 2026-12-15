import { makeBrokenDoc, makeDocx, makePdf } from '../../../../test/support/rag-fixtures.js';
import { NoExtractableTextError } from '../domain/errors.js';
import { DocumentTextExtractor } from './document-text-extractor.js';

const extractor = new DocumentTextExtractor();

describe('DocumentTextExtractor', () => {
  it('lê .txt e .md como UTF-8', async () => {
    expect(await extractor.extract('txt', Buffer.from('Olá, ação!'))).toBe('Olá, ação!');
    expect(await extractor.extract('md', Buffer.from('# Título\n\ntexto'))).toBe('# Título\n\ntexto');
  });

  it('recusa .txt que não é UTF-8 e arquivo vazio', async () => {
    await expect(extractor.extract('txt', Buffer.from([0xff, 0xfe, 0x41]))).rejects.toThrow(NoExtractableTextError);
    await expect(extractor.extract('md', Buffer.from('  \n '))).rejects.toThrow('vazio');
  });

  it('extrai o texto de um PDF com camada de texto', async () => {
    const text = await extractor.extract('pdf', makePdf('Garantia de doze meses'));
    expect(text).toContain('Garantia de doze meses');
  });

  it('recusa PDF sem texto (escaneado/em branco) com mensagem específica', async () => {
    await expect(extractor.extract('pdf', makePdf('', false))).rejects.toThrow(/PDF escaneado/);
  });

  it('recusa PDF corrompido (422), sem expor detalhe da biblioteca', async () => {
    const broken = Buffer.from('%PDF-1.4\nisto não é um pdf de verdade');
    const error = await extractor.extract('pdf', broken).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(NoExtractableTextError);
    expect((error as Error).message).toMatch(/corrompido ou protegido por senha/);
  });

  it('extrai o texto de um .docx, parágrafo por parágrafo', async () => {
    const text = await extractor.extract('docx', makeDocx(['Primeiro parágrafo', 'Segundo & último']));
    expect(text).toContain('Primeiro parágrafo');
    expect(text).toContain('Segundo & último');
  });

  it('recusa .docx sem texto e .docx corrompido', async () => {
    await expect(extractor.extract('docx', makeDocx(['']))).rejects.toThrow(NoExtractableTextError);
    await expect(extractor.extract('docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).rejects.toThrow(
      /corrompido ou protegido por senha/,
    );
  });

  it('recusa .doc ilegível (cabeçalho OLE com lixo) sem expor detalhe da biblioteca', async () => {
    await expect(extractor.extract('doc', makeBrokenDoc())).rejects.toThrow(/corrompido ou protegido por senha/);
  });
});
