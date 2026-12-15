import {
  FileContentMismatchError,
  NoExtractableTextError,
  UnsupportedFileTypeError,
} from './errors.js';
import type { SourceType } from './source.js';

export type FileSourceType = Exclude<SourceType, 'text'>;

const EXTENSIONS: Readonly<Record<string, FileSourceType>> = {
  '.md': 'md',
  '.txt': 'txt',
  '.pdf': 'pdf',
  '.doc': 'doc',
  '.docx': 'docx',
};

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function startsWith(buffer: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((byte, index) => buffer[index] === byte);
}

/** `%PDF-` pode vir até o byte 1024 (alguns geradores põem lixo antes do cabeçalho). */
function hasPdfHeader(buffer: Uint8Array): boolean {
  return Buffer.from(buffer.subarray(0, 1024)).includes('%PDF-', 0, 'latin1');
}

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot === -1 ? '' : fileName.slice(dot).toLowerCase();
}

/** Texto UTF-8 sem bytes nulos; senão não é um arquivo de texto. */
export function decodeUtf8Text(buffer: Uint8Array): string {
  if (buffer.includes(0)) {
    throw new NoExtractableTextError('O arquivo de texto contém bytes inválidos (não parece ser texto).');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new NoExtractableTextError('O arquivo de texto não está em UTF-8 válido. Salve-o como UTF-8 e tente de novo.');
  }
}

/**
 * Decide o tipo pela extensão **e** confere a assinatura do conteúdo (a extensão sozinha não basta).
 * `.txt`/`.md` são validados na extração (UTF-8).
 */
export function detectFileType(fileName: string, buffer: Uint8Array): FileSourceType {
  const extension = extensionOf(fileName);
  const type = EXTENSIONS[extension];
  if (type === undefined) throw new UnsupportedFileTypeError();

  switch (type) {
    case 'pdf':
      if (!hasPdfHeader(buffer)) throw new FileContentMismatchError(extension);
      break;
    case 'docx':
      if (startsWith(buffer, OLE_SIGNATURE)) {
        // Word protegido por senha é gravado como contêiner OLE, mesmo com extensão .docx.
        throw new NoExtractableTextError(
          'Este arquivo parece protegido por senha ou está em formato antigo. Remova a senha ou salve como .docx.',
        );
      }
      if (!startsWith(buffer, ZIP_SIGNATURE)) throw new FileContentMismatchError(extension);
      break;
    case 'doc':
      if (!startsWith(buffer, OLE_SIGNATURE)) throw new FileContentMismatchError(extension);
      break;
    case 'md':
    case 'txt':
      break;
  }
  return type;
}
