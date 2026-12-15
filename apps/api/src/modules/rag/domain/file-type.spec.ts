import { makeBrokenDoc, makeDocx, makePdf } from '../../../../test/support/rag-fixtures.js';
import { FileContentMismatchError, NoExtractableTextError, UnsupportedFileTypeError } from './errors.js';
import { decodeUtf8Text, detectFileType, extensionOf } from './file-type.js';

const text = Buffer.from('conteúdo');

describe('detectFileType', () => {
  it('aceita cada formato com a assinatura certa, sem diferenciar maiúsculas na extensão', () => {
    expect(detectFileType('a.md', text)).toBe('md');
    expect(detectFileType('A.TXT', text)).toBe('txt');
    expect(detectFileType('a.pdf', makePdf('oi'))).toBe('pdf');
    expect(detectFileType('a.docx', makeDocx(['oi']))).toBe('docx');
    expect(detectFileType('a.DOC', makeBrokenDoc())).toBe('doc');
  });

  it('recusa extensão fora da lista ou ausente (415)', () => {
    for (const name of ['a.exe', 'a.png', 'semextensao', 'a.pdf.exe']) {
      expect(() => detectFileType(name, text)).toThrow(UnsupportedFileTypeError);
    }
  });

  it('recusa conteúdo que não bate com a extensão (415)', () => {
    expect(() => detectFileType('a.pdf', text)).toThrow(FileContentMismatchError);
    expect(() => detectFileType('a.docx', text)).toThrow(FileContentMismatchError);
    expect(() => detectFileType('a.doc', text)).toThrow(FileContentMismatchError);
    expect(() => detectFileType('a.doc', makeDocx(['oi']))).toThrow(FileContentMismatchError);
  });

  it('aceita PDF com lixo antes do cabeçalho, até o byte 1024', () => {
    expect(detectFileType('a.pdf', Buffer.concat([Buffer.alloc(100, 32), makePdf('oi')]))).toBe('pdf');
    expect(() => detectFileType('a.pdf', Buffer.concat([Buffer.alloc(2000, 32), makePdf('oi')]))).toThrow(
      FileContentMismatchError,
    );
  });

  it('trata .docx em contêiner OLE (protegido por senha) como ilegível (422)', () => {
    expect(() => detectFileType('a.docx', makeBrokenDoc())).toThrow(NoExtractableTextError);
  });
});

describe('decodeUtf8Text', () => {
  it('decodifica UTF-8 válido', () => {
    expect(decodeUtf8Text(Buffer.from('ação'))).toBe('ação');
  });

  it('recusa bytes nulos e UTF-8 inválido (422)', () => {
    expect(() => decodeUtf8Text(Buffer.from([0x61, 0x00, 0x62]))).toThrow(NoExtractableTextError);
    expect(() => decodeUtf8Text(Buffer.from([0xff, 0xfe, 0x41]))).toThrow(NoExtractableTextError);
  });
});

describe('extensionOf', () => {
  it('devolve a última extensão em minúsculas', () => {
    expect(extensionOf('Arquivo.Final.PDF')).toBe('.pdf');
    expect(extensionOf('sem')).toBe('');
  });
});
