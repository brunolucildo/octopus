import { z } from 'zod';
import { PAI_MEMORY_CONTENT_MAX_LENGTH, PAI_MESSAGE_MAX_LENGTH } from '../../domain/limits.js';

const unknownField = {
  error: (issue: { code: string; keys?: string[] }) =>
    issue.code === 'unrecognized_keys' ? `Campo desconhecido: ${(issue.keys ?? []).join(', ')}.` : undefined,
};

/** Corpo de `POST /personal-ai/chat` (R3): campo desconhecido é recusado. */
export const personalChatSchema = z.strictObject(
  {
    message: z
      .string({ error: 'Mensagem deve ser um texto.' })
      .trim()
      .min(1, 'Mensagem é obrigatória.')
      .max(PAI_MESSAGE_MAX_LENGTH, `Mensagem deve ter no máximo ${PAI_MESSAGE_MAX_LENGTH} caracteres.`),
    conversationId: z.uuid({ error: 'conversationId inválido.' }).optional(),
  },
  unknownField,
);
export type PersonalChatBody = z.infer<typeof personalChatSchema>;

/** Campos de texto do multipart de `POST /personal-ai/chat/audio` (o áudio vem no campo `file`). */
export const personalAudioFieldsSchema = z.strictObject({ conversationId: z.uuid({ error: 'conversationId inválido.' }).optional() }, unknownField);
export type PersonalAudioFields = z.infer<typeof personalAudioFieldsSchema>;

export const idParamSchema = z.uuid({ error: 'ID inválido.' });

export const memoryUpdateSchema = z.strictObject(
  {
    content: z
      .string({ error: 'Conteúdo deve ser um texto.' })
      .trim()
      .min(1, 'Conteúdo é obrigatório.')
      .max(PAI_MEMORY_CONTENT_MAX_LENGTH, `Conteúdo deve ter no máximo ${PAI_MEMORY_CONTENT_MAX_LENGTH} caracteres.`),
  },
  unknownField,
);
export type MemoryUpdateBody = z.infer<typeof memoryUpdateSchema>;
