import { RAG_SOURCE_NAME_MAX_LENGTH } from './limits.js';
import { stripControlChars, type Chunk } from './text.js';

export const SOURCE_TYPES = ['text', 'md', 'txt', 'pdf', 'doc', 'docx'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** Uma ingestão (texto colado ou arquivo). Derivada dos metadados gravados no Pinecone. */
export type Source = {
  id: string;
  name: string;
  type: SourceType;
  chunkCount: number;
  characters: number;
  createdAt: Date;
};

/** Metadados gravados em cada vetor (o trecho `#0` serve de registro da fonte). */
export type ChunkMetadata = {
  sourceId: string;
  sourceName: string;
  sourceType: SourceType;
  chunkIndex: number;
  chunkCount: number;
  characters: number;
  createdAt: string;
  text: string;
};

export type VectorRecord = { id: string; values: number[]; metadata: ChunkMetadata };

export type SearchHit = {
  sourceId: string;
  sourceName: string;
  chunkIndex: number;
  score: number;
  text: string;
};

const SEPARATOR = '#';

export function vectorId(sourceId: string, chunkIndex: number): string {
  return `${sourceId}${SEPARATOR}${chunkIndex}`;
}

/** Prefixo comum a todos os vetores de uma fonte. */
export function sourcePrefix(sourceId: string): string {
  return `${sourceId}${SEPARATOR}`;
}

export function isSourceRecordId(id: string): boolean {
  return id.endsWith(`${SEPARATOR}0`);
}

export function toSource(metadata: ChunkMetadata): Source {
  return {
    id: metadata.sourceId,
    name: metadata.sourceName,
    type: metadata.sourceType,
    chunkCount: metadata.chunkCount,
    characters: metadata.characters,
    createdAt: new Date(metadata.createdAt),
  };
}

/**
 * Monta os registros da fonte. O trecho `#0` vai por **último** na lista: só depois dele a fonte aparece
 * na listagem, então uma gravação interrompida não deixa uma fonte pela metade visível.
 */
export function buildVectorRecords(input: {
  sourceId: string;
  name: string;
  type: SourceType;
  characters: number;
  createdAt: Date;
  chunks: readonly Chunk[];
  embeddings: readonly number[][];
}): VectorRecord[] {
  const { sourceId, name, type, characters, createdAt, chunks, embeddings } = input;
  const records = chunks.map((chunk, position): VectorRecord => ({
    id: vectorId(sourceId, chunk.index),
    values: embeddings[position] ?? [],
    metadata: {
      sourceId,
      sourceName: name,
      sourceType: type,
      chunkIndex: chunk.index,
      chunkCount: chunks.length,
      characters,
      createdAt: createdAt.toISOString(),
      text: chunk.text,
    },
  }));
  return [...records.filter((record) => record.metadata.chunkIndex !== 0), ...records.filter((record) => record.metadata.chunkIndex === 0)];
}

/** Nome padrão de uma fonte de texto colado. */
export function defaultTextSourceName(now: Date): string {
  const date = now.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `Texto colado em ${date}`;
}

/**
 * O multer lê o nome do arquivo como latin1; navegadores enviam UTF-8. Reverte o mojibake quando o nome só
 * tem caracteres latin1 e a leitura como UTF-8 é válida.
 */
export function fixFileNameEncoding(name: string): string {
  for (let i = 0; i < name.length; i += 1) if (name.charCodeAt(i) > 0xff) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('�') ? name : decoded;
}

/** Nome-base do arquivo, sem caminho nem caracteres de controle, limitado ao tamanho máximo. */
export function fileSourceName(originalName: string): string {
  const base = fixFileNameEncoding(originalName).split(/[\\/]/).pop() ?? '';
  return stripControlChars(base, false).trim().slice(0, RAG_SOURCE_NAME_MAX_LENGTH);
}
