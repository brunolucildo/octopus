import { z } from 'zod';
import {
  RAG_QUERY_MAX_LENGTH,
  RAG_SEARCH_TOP_K_DEFAULT,
  RAG_SEARCH_TOP_K_MAX,
  RAG_SOURCE_NAME_MAX_LENGTH,
  RAG_TEXT_MAX_CHARS,
} from '../../domain/limits.js';

const sourceNameSchema = z
  .string({ error: 'Nome deve ser um texto.' })
  .trim()
  .min(1, 'Nome não pode ser vazio.')
  .max(RAG_SOURCE_NAME_MAX_LENGTH, `Nome deve ter no máximo ${RAG_SOURCE_NAME_MAX_LENGTH} caracteres.`);

export const ingestTextSchema = z.strictObject({
  name: sourceNameSchema.optional(),
  text: z
    .string({ error: 'Texto deve ser um texto.' })
    .trim()
    .min(1, 'Texto é obrigatório.')
    .max(RAG_TEXT_MAX_CHARS, `Texto deve ter no máximo ${RAG_TEXT_MAX_CHARS} caracteres.`),
});

/** Campos de texto do `multipart/form-data` de `POST /rag/sources/file` (o arquivo vem em `file`). */
export const ingestFileFieldsSchema = z.object({ name: sourceNameSchema.optional() });

export const searchSchema = z.strictObject({
  query: z
    .string({ error: 'Pergunta deve ser um texto.' })
    .trim()
    .min(1, 'Pergunta é obrigatória.')
    .max(RAG_QUERY_MAX_LENGTH, `Pergunta deve ter no máximo ${RAG_QUERY_MAX_LENGTH} caracteres.`),
  topK: z
    .number({ error: 'topK deve ser um número.' })
    .int('topK deve ser inteiro.')
    .min(1, 'topK deve ser no mínimo 1.')
    .max(RAG_SEARCH_TOP_K_MAX, `topK deve ser no máximo ${RAG_SEARCH_TOP_K_MAX}.`)
    .default(RAG_SEARCH_TOP_K_DEFAULT),
});

export const sourceIdParamSchema = z.uuid('ID da fonte deve ser um UUID válido.');

export type IngestTextBody = z.infer<typeof ingestTextSchema>;
export type IngestFileFields = z.infer<typeof ingestFileFieldsSchema>;
export type SearchBody = z.infer<typeof searchSchema>;
