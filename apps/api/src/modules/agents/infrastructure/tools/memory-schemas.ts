import { z } from 'zod';
import {
  MEMORY_CONTENT_MAX_LENGTH,
  MEMORY_KEY_MAX_LENGTH,
  MEMORY_KEY_PATTERN,
  NOTE_CONTENT_MAX_LENGTH,
} from '../../domain/memory.js';

/** Chave de memória ou nota: minúsculas, números, `_` e `-`, começando por letra ou número. */
export const memoryKeySchema = z
  .string({ error: 'Chave deve ser um texto.' })
  .trim()
  .min(1, 'Chave é obrigatória.')
  .max(MEMORY_KEY_MAX_LENGTH, `Chave deve ter no máximo ${MEMORY_KEY_MAX_LENGTH} caracteres.`)
  .regex(MEMORY_KEY_PATTERN, 'Chave deve usar só letras minúsculas, números, "_" e "-", começando por letra ou número.');

export function contentSchema(maxLength: number) {
  return z
    .string({ error: 'Conteúdo deve ser um texto.' })
    .trim()
    .min(1, 'Conteúdo é obrigatório.')
    .max(maxLength, `Conteúdo deve ter no máximo ${maxLength} caracteres.`);
}

export const memoryContentSchema = contentSchema(MEMORY_CONTENT_MAX_LENGTH);
export const noteContentSchema = contentSchema(NOTE_CONTENT_MAX_LENGTH);
