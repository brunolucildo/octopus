import { Inject, Injectable, Logger } from '@nestjs/common';
import { wrapExternalContent } from '../../agents/domain/guardrails/messages.js';
import {
  ApprovalAlreadyDecidedError,
  ApprovalNotFoundError,
  AudioTurnTimeoutError,
  ConsentRequiredError,
  ConversationNotFoundError,
  NoSpeechError,
  PersonalAiNotConfiguredError,
} from '../domain/errors.js';
import { validateAudio } from '../domain/audio.js';
import { PAI_AUDIO_MAX_SECONDS, PAI_TITLE_MAX_LENGTH, PAI_TTS_MAX_CHARS } from '../domain/limits.js';
import type { Approval, PendingApprovalView, TurnMode } from '../domain/types.js';
import { PERSONAL_AI_CONFIG, type PersonalAiConfig } from '../infrastructure/personal-ai-config.js';
import { PersonalDbService } from './personal-db.service.js';
import { PersonalTurnService, type PersonalTurn, type TurnResult } from './personal-turn.service.js';
import {
  SPEECH_TO_TEXT,
  TEXT_TO_SPEECH,
  type SpeechToText,
  type TextToSpeech,
} from './ports/ai-ports.js';
import {
  APPROVALS_REPOSITORY,
  CONSENTS_REPOSITORY,
  CONVERSATIONS_REPOSITORY,
  type ApprovalsRepository,
  type ConsentsRepository,
  type ConversationsRepository,
} from './ports/repositories.js';

/** Turno de texto aceito: o stream pode abrir; `run` nunca lança. */
export type TextTurn = { conversationId: string; run: () => Promise<TurnResult>; discard: () => void };

export type AudioTurnResponse = {
  conversationId: string;
  messageId: string | null;
  status: 'completed' | 'awaiting_approval';
  userTranscript: string | null;
  text: string;
  audio: { mimeType: string; base64: string } | null;
  warning?: string;
  approval?: PendingApprovalView;
  approvals: PendingApprovalView[];
};

/** O turno terminou em falha (guardrail, modelo...): o controller traduz para `422`/`502`. */
export class TurnFailedError extends Error {
  constructor(
    message: string,
    readonly rule?: string,
  ) {
    super(message);
    this.name = 'TurnFailedError';
  }
}

export type ApprovalDecision = 'approve' | 'reject';
export type ApprovalTurn = { mode: TurnMode; conversationId: string; run: () => Promise<TurnResult>; discard: () => void };

const titleOf = (message: string): string => message.replace(/\s+/g, ' ').trim().slice(0, PAI_TITLE_MAX_LENGTH);

/**
 * Casos de uso do chat (spec 0022): texto, áudio e a decisão de aprovação. Cada um valida consentimento (R23),
 * resolve a conversa do usuário (R13), reserva a vaga (R16) e só então roda o turno.
 */
@Injectable()
export class PersonalChatService {
  private readonly logger = new Logger(PersonalChatService.name);

  constructor(
    private readonly turns: PersonalTurnService,
    private readonly db: PersonalDbService,
    @Inject(PERSONAL_AI_CONFIG) private readonly config: PersonalAiConfig,
    @Inject(CONVERSATIONS_REPOSITORY) private readonly conversations: ConversationsRepository,
    @Inject(APPROVALS_REPOSITORY) private readonly approvals: ApprovalsRepository,
    @Inject(CONSENTS_REPOSITORY) private readonly consents: ConsentsRepository,
    @Inject(SPEECH_TO_TEXT) private readonly stt: SpeechToText,
    @Inject(TEXT_TO_SPEECH) private readonly tts: TextToSpeech,
  ) {}

  /** Recusas (503/403/404/422/429) saem aqui, antes de abrir o stream. */
  async startText(userId: string, input: { conversationId?: string; message: string }): Promise<TextTurn> {
    await this.requireConsent(userId);
    return this.prepare(userId, input.conversationId, input.message, 'text');
  }

  async chatAudio(userId: string, input: { conversationId?: string; bytes: Uint8Array }): Promise<AudioTurnResponse> {
    await this.requireConsent(userId);
    if (!process.env.OPENAI_API_KEY?.trim()) throw new PersonalAiNotConfiguredError();
    const audio = validateAudio(input.bytes);
    if (input.conversationId !== undefined && (await this.conversations.find(userId, input.conversationId)) === null) {
      throw new ConversationNotFoundError();
    }

    const budget = new AbortController();
    const timer = setTimeout(() => budget.abort(), this.config.audioTurnTimeoutMs);
    let prepared: { conversationId: string; run: () => Promise<TurnResult>; discard: () => void } | undefined;
    try {
      const startedAt = performance.now();
      const transcription = await this.stt.transcribe(audio, budget.signal);
      this.logger.log({ event: 'personal_ai.stt', durationMs: Math.round(performance.now() - startedAt), seconds: transcription.durationSeconds });
      if (transcription.durationSeconds !== null && transcription.durationSeconds > PAI_AUDIO_MAX_SECONDS) {
        throw new NoSpeechError(`O áudio tem mais de ${PAI_AUDIO_MAX_SECONDS} segundos.`);
      }
      const spoken = transcription.text.trim();
      if (spoken === '') throw new NoSpeechError();

      prepared = await this.prepare(userId, input.conversationId, spoken, 'audio');
      const result = await this.within(budget.signal, prepared.run());
      return await this.toAudioResponse(result, spoken, budget.signal);
    } catch (error) {
      if (budget.signal.aborted) {
        prepared?.discard();
        throw new AudioTurnTimeoutError();
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Decide uma aprovação pendente e prepara a retomada no formato do turno de origem (R8). A vaga é reservada antes
   * de decidir: se o limite recusar (429), a aprovação continua pendente.
   */
  async decide(userId: string, approvalId: string, decision: ApprovalDecision): Promise<ApprovalTurn> {
    const approval = await this.approvals.find(userId, approvalId);
    if (approval === null) throw new ApprovalNotFoundError();
    if (approval.status !== 'pending') throw new ApprovalAlreadyDecidedError();
    if (approval.expiresAt.getTime() <= Date.now()) {
      if (await this.approvals.decide(approval.id, 'expired')) await this.db.recordRejected(approval);
      throw new ApprovalAlreadyDecidedError();
    }

    const turn = this.turns.prepare({
      userId,
      conversationId: approval.conversationId,
      mode: approval.mode,
      internal: true,
      message: () => this.resumeMessage(approval, decision),
    });
    // Decide só depois da vaga; a decisão é atômica (a segunda tentativa recebe 409).
    if (!(await this.approvals.decide(approval.id, decision === 'approve' ? 'approved' : 'rejected'))) {
      turn.discard();
      throw new ApprovalAlreadyDecidedError();
    }
    return { mode: approval.mode, conversationId: approval.conversationId, run: () => turn.run(), discard: () => turn.discard() };
  }

  /** Retomada de um turno de áudio: mesmo orçamento de tempo e mesma resposta JSON (R4, R8). */
  async resumeAudio(turn: ApprovalTurn): Promise<AudioTurnResponse> {
    const budget = new AbortController();
    const timer = setTimeout(() => budget.abort(), this.config.audioTurnTimeoutMs);
    try {
      const result = await this.within(budget.signal, turn.run());
      return await this.toAudioResponse(result, null, budget.signal);
    } catch (error) {
      if (budget.signal.aborted) {
        turn.discard();
        throw new AudioTurnTimeoutError();
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /** O que o agente lê ao retomar: o resultado (dado) da execução aprovada ou a recusa. */
  private async resumeMessage(approval: Approval, decision: ApprovalDecision): Promise<string> {
    if (decision === 'reject') {
      await this.db.recordRejected(approval);
      return `[Sistema] O operador RECUSOU a operação "${approval.summary}". Nada foi executado. Avise o operador de que a operação foi cancelada e conclua.`;
    }
    const result = await this.db.runApproved(approval);
    const outcome = wrapExternalContent('db_execute', JSON.stringify(result.ok ? { ok: true, command: result.command, rowCount: result.rowCount } : result));
    return `[Sistema] O operador APROVOU a operação "${approval.summary}" e ela foi executada. Resultado:\n${outcome}\nInforme o resultado ao operador e conclua.`;
  }

  private async requireConsent(userId: string): Promise<void> {
    if ((await this.consents.find(userId)) === null) throw new ConsentRequiredError();
  }

  /** Resolve a conversa (cria se nova), valida e reserva a vaga; uma conversa criada à toa é desfeita se o turno for recusado. */
  private async prepare(
    userId: string,
    conversationId: string | undefined,
    message: string,
    mode: TurnMode,
  ): Promise<{ conversationId: string; run: () => Promise<TurnResult>; discard: () => void }> {
    let id = conversationId;
    let created = false;
    if (id === undefined) {
      id = (await this.conversations.create(userId, titleOf(message))).id;
      created = true;
    } else if ((await this.conversations.find(userId, id)) === null) {
      throw new ConversationNotFoundError();
    }

    let turn: PersonalTurn;
    try {
      turn = this.turns.prepare({ userId, conversationId: id, message, mode });
    } catch (error) {
      if (created) await this.conversations.delete(userId, id).catch(() => undefined);
      throw error;
    }
    return { conversationId: id, run: () => turn.run(), discard: () => turn.discard() };
  }

  /** Orçamento do turno de áudio: estourou, devolve 504 e a vaga (o turno em curso termina sozinho em segundo plano). */
  private within(signal: AbortSignal, work: Promise<TurnResult>): Promise<TurnResult> {
    return new Promise<TurnResult>((resolve, reject) => {
      const onAbort = (): void => reject(new AudioTurnTimeoutError());
      if (signal.aborted) onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
      work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  }

  /** Resposta em áudio: voz só até 4 000 caracteres e só em turno concluído; falha de TTS cai para o texto (R4, R19). */
  async toAudioResponse(result: TurnResult, userTranscript: string | null, signal?: AbortSignal): Promise<AudioTurnResponse> {
    if (result.status === 'failed') throw new TurnFailedError(result.error?.message ?? 'Não foi possível concluir a resposta.', result.error?.rule);
    const base = {
      conversationId: result.conversationId,
      messageId: result.messageId,
      userTranscript,
      text: result.text,
      approvals: result.approvals,
      ...(result.approvals[0] !== undefined ? { approval: result.approvals[0] } : {}),
    };
    if (result.status === 'awaiting_approval') return { ...base, status: 'awaiting_approval', audio: null };
    if (result.text.length > PAI_TTS_MAX_CHARS) {
      return { ...base, status: 'completed', audio: null, warning: 'A resposta é longa demais para ser lida em voz alta. Leia o texto na tela.' };
    }
    const startedAt = performance.now();
    try {
      const speech = await this.tts.synthesize(result.text, signal);
      this.logger.log({ event: 'personal_ai.tts', durationMs: Math.round(performance.now() - startedAt), chars: result.text.length });
      return { ...base, status: 'completed', audio: { mimeType: speech.mimeType, base64: Buffer.from(speech.bytes).toString('base64') } };
    } catch {
      this.logger.warn({ event: 'personal_ai.tts', outcome: 'failed' });
      return { ...base, status: 'completed', audio: null, warning: 'Não foi possível gerar o áudio agora. Leia o texto na tela.' };
    }
  }
}
