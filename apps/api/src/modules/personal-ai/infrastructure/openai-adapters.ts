import { createOpenAI } from '@ai-sdk/openai';
import { generateText } from 'ai';
import { z } from 'zod';
import { redactSecrets } from '../../agents/domain/run-failure.js';
import type { SpeechToText, SynthesizedAudio, TextCompletion, TextToSpeech, Transcription } from '../application/ports/ai-ports.js';
import { PersonalAiNotConfiguredError, SpeechProviderError } from '../domain/errors.js';
import type { PersonalAiConfig } from './personal-ai-config.js';

type Env = Readonly<Record<string, string | undefined>>;

const STT_URL = 'https://api.openai.com/v1/audio/transcriptions';
const TTS_URL = 'https://api.openai.com/v1/audio/speech';
export const SPEECH_TIMEOUT_MS = 30_000;

function apiKeyOf(env: Env): string {
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) throw new PersonalAiNotConfiguredError();
  return key;
}

const FILE_NAME_BY_MIME: Readonly<Record<string, string>> = {
  'audio/webm': 'audio.webm',
  'audio/ogg': 'audio.ogg',
  'audio/mp4': 'audio.mp4',
  'audio/wav': 'audio.wav',
};

const transcriptionSchema = z.object({
  text: z.string(),
  usage: z.object({ seconds: z.number().optional() }).partial().nullish(),
});

/**
 * STT da OpenAI (`POST /v1/audio/transcriptions`). Corpo e erro do provedor nunca entram em mensagem ou log; a
 * duração vem de `usage.seconds` quando o modelo a informa.
 */
export class OpenAiSpeechToText implements SpeechToText {
  constructor(
    private readonly config: Pick<PersonalAiConfig, 'sttModel'>,
    private readonly env: Env = process.env,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async transcribe(audio: { bytes: Uint8Array; mimeType: string }, signal?: AbortSignal): Promise<Transcription> {
    const apiKey = apiKeyOf(this.env);
    const form = new FormData();
    form.set('model', this.config.sttModel);
    form.set('language', 'pt');
    form.set('response_format', 'json');
    form.set('file', new Blob([audio.bytes as BlobPart], { type: audio.mimeType }), FILE_NAME_BY_MIME[audio.mimeType] ?? 'audio.webm');

    const timeout = AbortSignal.timeout(SPEECH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.fetchFn(STT_URL, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}` },
        body: form,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      throw new SpeechProviderError('Não foi possível transcrever o áudio agora. Tente novamente.');
    }
    if (!response.ok) throw new SpeechProviderError('Não foi possível transcrever o áudio agora. Tente novamente.');
    const parsed = transcriptionSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new SpeechProviderError('Resposta inesperada do serviço de transcrição.');
    return { text: parsed.data.text.trim(), durationSeconds: parsed.data.usage?.seconds ?? null };
  }
}

/** TTS da OpenAI (`POST /v1/audio/speech`), sempre MP3. */
export class OpenAiTextToSpeech implements TextToSpeech {
  constructor(
    private readonly config: Pick<PersonalAiConfig, 'ttsModel' | 'ttsVoice'>,
    private readonly env: Env = process.env,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async synthesize(text: string, signal?: AbortSignal): Promise<SynthesizedAudio> {
    const apiKey = apiKeyOf(this.env);
    const timeout = AbortSignal.timeout(SPEECH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.fetchFn(TTS_URL, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: this.config.ttsModel, voice: this.config.ttsVoice, input: text, response_format: 'mp3' }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      throw new SpeechProviderError('Não foi possível gerar o áudio agora.');
    }
    if (!response.ok) throw new SpeechProviderError('Não foi possível gerar o áudio agora.');
    return { mimeType: 'audio/mpeg', bytes: new Uint8Array(await response.arrayBuffer()) };
  }
}

/** Chamada simples ao modelo (extração de memórias) pelo AI SDK, com a chave só do servidor. */
export class AiSdkTextCompletion implements TextCompletion {
  constructor(
    private readonly config: Pick<PersonalAiConfig, 'extractorModel'>,
    private readonly env: Env = process.env,
  ) {}

  async complete(input: { instructions: string; prompt: string; signal?: AbortSignal }): Promise<string> {
    const apiKey = apiKeyOf(this.env);
    try {
      const result = await generateText({
        model: createOpenAI({ apiKey })(this.config.extractorModel),
        instructions: input.instructions,
        prompt: input.prompt,
        maxOutputTokens: 600,
        temperature: 0,
        abortSignal: input.signal ? AbortSignal.any([input.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
      });
      return result.text;
    } catch (error) {
      throw new Error(redactSecrets(error instanceof Error ? error.message : String(error), [apiKey]));
    }
  }
}
