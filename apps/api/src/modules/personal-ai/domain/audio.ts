import { PAI_AUDIO_MAX_BYTES } from './limits.js';
import { AudioTooLargeError, AudioTypeError } from './errors.js';

export type AudioFormat = 'webm' | 'ogg' | 'mp4' | 'wav';

const MIME_BY_FORMAT: Readonly<Record<AudioFormat, string>> = {
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  mp4: 'audio/mp4',
  wav: 'audio/wav',
};

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((value, index) => bytes[offset + index] === value);
}

/** Formato real pela assinatura do arquivo; o `Content-Type` enviado pelo cliente é ignorado (R4). */
export function detectAudioFormat(bytes: Uint8Array): AudioFormat | null {
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return 'webm';
  if (startsWith(bytes, [0x4f, 0x67, 0x67, 0x53])) return 'ogg';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x41, 0x56, 0x45], 8)) return 'wav';
  if (startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4)) return 'mp4';
  return null;
}

export type ValidAudio = { format: AudioFormat; mimeType: string; bytes: Uint8Array };

/** Tamanho primeiro (413), depois assinatura (415). */
export function validateAudio(bytes: Uint8Array): ValidAudio {
  if (bytes.byteLength > PAI_AUDIO_MAX_BYTES) throw new AudioTooLargeError();
  const format = detectAudioFormat(bytes);
  if (format === null) throw new AudioTypeError();
  return { format, mimeType: MIME_BY_FORMAT[format], bytes };
}
