import { Injectable } from '@nestjs/common';
import { defaultTextSourceName, type Source } from '../../domain/source.js';
import { SourceIngestionService } from '../source-ingestion.service.js';

export type IngestTextInput = { name?: string; text: string };

@Injectable()
export class IngestTextUseCase {
  constructor(private readonly ingestion: SourceIngestionService) {}

  execute({ name, text }: IngestTextInput): Promise<Source> {
    return this.ingestion.ingest({ name: name ?? defaultTextSourceName(new Date()), type: 'text', rawText: text });
  }
}
