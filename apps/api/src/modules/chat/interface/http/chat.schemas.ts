import { z } from 'zod';
import { CHAT_MESSAGE_MAX_LENGTH } from '../../domain/chat.js';

/** Corpo de `POST /chat` (spec 0019, R5): só a mensagem atual; campo desconhecido é recusado (R19). */
export const chatMessageSchema = z.strictObject(
  {
    message: z
      .string({ error: 'Mensagem deve ser um texto.' })
      .trim()
      .min(1, 'Mensagem é obrigatória.')
      .max(CHAT_MESSAGE_MAX_LENGTH, `Mensagem deve ter no máximo ${CHAT_MESSAGE_MAX_LENGTH} caracteres.`),
  },
  {
    error: (issue) =>
      issue.code === 'unrecognized_keys'
        ? `Campo desconhecido: ${issue.keys.join(', ')}. Envie só { "message" }; o chat não recebe histórico.`
        : undefined,
  },
);

export type ChatMessageBody = z.infer<typeof chatMessageSchema>;
