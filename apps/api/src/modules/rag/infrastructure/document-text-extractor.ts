import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import WordExtractor from 'word-extractor';
import type { FileTextExtractor } from '../application/ports/file-text-extractor.js';
import { decodeUtf8Text, type FileSourceType } from '../domain/file-type.js';
import { NoExtractableTextError } from '../domain/errors.js';
import { normalizeText } from '../domain/text.js';

const UNREADABLE: Readonly<Record<Exclude<FileSourceType, 'md' | 'txt'>, string>> = {
  pdf: 'Não foi possível ler este PDF (corrompido ou protegido por senha).',
  docx: 'Não foi possível ler este arquivo .docx (corrompido ou protegido por senha).',
  doc: 'Não foi possível ler este arquivo .doc (corrompido ou protegido por senha).',
};

const EMPTY: Readonly<Record<FileSourceType, string>> = {
  pdf: 'Este PDF não tem texto extraível (PDF escaneado, só com imagens, não é suportado).',
  docx: 'Este arquivo .docx não tem texto.',
  doc: 'Este arquivo .doc não tem texto.',
  md: 'Este arquivo está vazio.',
  txt: 'Este arquivo está vazio.',
};

async function extractPdf(content: Buffer): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(content));
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

async function extractDocx(content: Buffer): Promise<string> {
  const { value } = await mammoth.extractRawText({ buffer: content });
  return value;
}

async function extractDoc(content: Buffer): Promise<string> {
  const document = await new WordExtractor().extract(content);
  return document.getBody();
}

/**
 * Extrai o texto em memória: `.md`/`.txt` como UTF-8 e `.pdf` (`unpdf`), `.docx` (`mammoth`) e `.doc`
 * (`word-extractor`) por biblioteca. Erro da biblioteca vira mensagem genérica em pt-BR; sem OCR.
 */
export class DocumentTextExtractor implements FileTextExtractor {
  async extract(type: FileSourceType, content: Buffer): Promise<string> {
    const text = await this.read(type, content);
    if (normalizeText(text) === '') throw new NoExtractableTextError(EMPTY[type]);
    return text;
  }

  private async read(type: FileSourceType, content: Buffer): Promise<string> {
    switch (type) {
      case 'md':
      case 'txt':
        return decodeUtf8Text(content);
      case 'pdf':
        return this.guard(type, () => extractPdf(content));
      case 'docx':
        return this.guard(type, () => extractDocx(content));
      case 'doc':
        return this.guard(type, () => extractDoc(content));
    }
  }

  private async guard(type: Exclude<FileSourceType, 'md' | 'txt'>, read: () => Promise<string>): Promise<string> {
    try {
      return await read();
    } catch {
      throw new NoExtractableTextError(UNREADABLE[type]);
    }
  }
}
