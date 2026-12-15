import type { FileSourceType } from '../../domain/file-type.js';

export interface FileTextExtractor {
  /**
   * Texto do arquivo. Lança `NoExtractableTextError` para arquivo vazio, sem camada de texto, protegido
   * por senha, corrompido ou texto que não é UTF-8.
   */
  extract(type: FileSourceType, content: Buffer): Promise<string>;
}

export const FILE_TEXT_EXTRACTOR = Symbol('FILE_TEXT_EXTRACTOR');
