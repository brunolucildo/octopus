/** Chamada simples de texto (extração de memórias). Pode lançar; quem chama trata a falha. */
export interface TextCompletion {
  complete(input: { instructions: string; prompt: string; signal?: AbortSignal }): Promise<string>;
}
export const TEXT_COMPLETION = Symbol('PAI_TEXT_COMPLETION');

export type Transcription = { text: string; durationSeconds: number | null };

export interface SpeechToText {
  /** Lança `SpeechProviderError` em falha do provedor e `PersonalAiNotConfiguredError` sem chave. */
  transcribe(audio: { bytes: Uint8Array; mimeType: string }, signal?: AbortSignal): Promise<Transcription>;
}
export const SPEECH_TO_TEXT = Symbol('PAI_SPEECH_TO_TEXT');

export type SynthesizedAudio = { mimeType: string; bytes: Uint8Array };

export interface TextToSpeech {
  synthesize(text: string, signal?: AbortSignal): Promise<SynthesizedAudio>;
}
export const TEXT_TO_SPEECH = Symbol('PAI_TEXT_TO_SPEECH');
