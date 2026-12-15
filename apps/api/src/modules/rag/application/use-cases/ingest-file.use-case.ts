import { Inject, Injectable, Logger } from '@nestjs/common';
import { detectFileType } from '../../domain/file-type.js';
import { fileSourceName, type Source } from '../../domain/source.js';
import { FILE_TEXT_EXTRACTOR, type FileTextExtractor } from '../ports/file-text-extractor.js';
import { SourceIngestionService } from '../source-ingestion.service.js';

export type IngestFileInput = { fileName: string; content: Buffer; name?: string };

/** O arquivo é processado só em memória: nunca é gravado em disco. */
@Injectable()
export class IngestFileUseCase {
  private readonly logger = new Logger(IngestFileUseCase.name);

  constructor(
    @Inject(FILE_TEXT_EXTRACTOR) private readonly extractor: FileTextExtractor,
    private readonly ingestion: SourceIngestionService,
  ) {}

  async execute({ fileName, content, name }: IngestFileInput): Promise<Source> {
    const type = detectFileType(fileName, content);

    let rawText: string;
    try {
      rawText = await this.extractor.extract(type, content);
    } catch (error) {
      this.logger.warn({
        event: 'rag.source.failed',
        stage: 'extract',
        type,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      throw error;
    }

    const sourceName = name ?? (fileSourceName(fileName) || `arquivo.${type}`);
    return this.ingestion.ingest({ name: sourceName, type, rawText });
  }
}
