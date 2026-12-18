import { describe, expect, it } from 'vitest';
import { AudioTooLargeError, AudioTypeError } from './errors.js';
import { detectAudioFormat, validateAudio } from './audio.js';
import { PAI_AUDIO_MAX_BYTES } from './limits.js';

const pad = (head: number[], size = 32) => Uint8Array.from([...head, ...Array.from({ length: size }, () => 0)]);

describe('detectAudioFormat', () => {
  it('reconhece webm, ogg, wav e mp4 pela assinatura', () => {
    expect(detectAudioFormat(pad([0x1a, 0x45, 0xdf, 0xa3]))).toBe('webm');
    expect(detectAudioFormat(pad([0x4f, 0x67, 0x67, 0x53]))).toBe('ogg');
    expect(detectAudioFormat(pad([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]))).toBe('wav');
    expect(detectAudioFormat(pad([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]))).toBe('mp4');
  });

  it('não confia em outro conteúdo (ex.: texto ou executável)', () => {
    expect(detectAudioFormat(new TextEncoder().encode('<html>não é áudio</html>'))).toBeNull();
    expect(detectAudioFormat(pad([0x4d, 0x5a]))).toBeNull();
  });
});

describe('validateAudio', () => {
  it('acima de 10 MiB falha antes de olhar o formato', () => {
    expect(() => validateAudio(new Uint8Array(PAI_AUDIO_MAX_BYTES + 1))).toThrow(AudioTooLargeError);
  });

  it('formato desconhecido falha com 415', () => {
    expect(() => validateAudio(pad([1, 2, 3, 4]))).toThrow(AudioTypeError);
  });

  it('devolve o mime canônico', () => {
    expect(validateAudio(pad([0x1a, 0x45, 0xdf, 0xa3])).mimeType).toBe('audio/webm');
  });
});
