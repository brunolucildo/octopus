import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { describeSendError } from "@/features/chat/use-chat";
import {
  decideAudio,
  decideText,
  getConversation,
  sendAudio,
  sendText,
  type ApprovalView,
  type AudioTurn,
  type PersonalStreamEvent,
} from "./api";

export type ChatItem = {
  id: string;
  role: "user" | "assistant";
  mode: "text" | "audio";
  text: string;
  /** `pending`: fala ainda sendo transcrita (só o usuário, modo áudio). */
  status: "pending" | "streaming" | "done" | "error";
  error: string | null;
  audioUrl: string | null;
  warning: string | null;
  /** Reproduzir sozinho: só depois de um gesto do usuário (o envio por voz), R19. */
  autoPlay: boolean;
};

export type Phase = "idle" | "thinking" | "streaming" | "audio";

export const PERSONAL_QUERY_KEYS = { conversations: ["personal-ai", "conversations"] as const };

const INTERRUPTED = "A conexão foi interrompida antes do fim da resposta. Tente de novo.";

const newId = () => crypto.randomUUID();

function item(partial: Partial<ChatItem> & Pick<ChatItem, "role" | "mode">): ChatItem {
  return { id: newId(), text: "", status: "done", error: null, audioUrl: null, warning: null, autoPlay: false, ...partial };
}

function audioUrlOf(audio: AudioTurn["audio"]): string | null {
  if (audio === null) return null;
  const binary = atob(audio.base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return URL.createObjectURL(new Blob([bytes], { type: audio.mimeType }));
}

/**
 * Conversa do agente pessoal (spec 0022): texto por SSE, áudio por JSON, aprovações destrutivas e histórico.
 * Recusas antes do stream (`403`, `422`, `429`, `503`...) não entram na conversa: viram `formError` e a entrada
 * (texto ou gravação) fica disponível para reenviar.
 */
export function usePersonalChat() {
  const queryClient = useQueryClient();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalView[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [formError, setFormError] = useState<string | null>(null);
  /** Gravação recusada pela API: fica guardada para reenviar sem gravar de novo (spec §5, Erro). */
  const [failedRecording, setFailedRecording] = useState<Blob | null>(null);
  const controller = useRef<AbortController | null>(null);
  const urls = useRef<string[]>([]);
  const conversationRef = useRef<string | null>(null);
  conversationRef.current = conversationId;

  useEffect(
    () => () => {
      controller.current?.abort();
      for (const url of urls.current) URL.revokeObjectURL(url);
    },
    [],
  );

  const update = useCallback((id: string, change: (current: ChatItem) => ChatItem) => {
    setItems((current) => current.map((entry) => (entry.id === id ? change(entry) : entry)));
  }, []);

  const refreshList = useCallback(
    () => queryClient.invalidateQueries({ queryKey: PERSONAL_QUERY_KEYS.conversations }),
    [queryClient],
  );

  const busy = phase !== "idle";

  /** Aplica os eventos de um turno de texto ao item da resposta; devolve se o turno terminou (done ou error). */
  const textHandlers = useCallback(
    (assistantId: string, mode: "text" | "audio", flags: { finished: boolean }) => (event: PersonalStreamEvent) => {
      if (event.type === "meta") setConversationId(event.conversationId);
      else if (event.type === "delta") {
        setPhase("streaming");
        update(assistantId, (current) => ({ ...current, text: current.text + event.text }));
      } else if (event.type === "approval_required") {
        const { type: _type, ...view } = event;
        setApprovals((current) => [...current, { ...view, mode }]);
      } else if (event.type === "done") {
        flags.finished = true;
        setConversationId(event.conversationId);
        update(assistantId, (current) => ({ ...current, status: "done" }));
      } else {
        flags.finished = true;
        update(assistantId, (current) => ({ ...current, status: "error", error: event.message }));
      }
    },
    [update],
  );

  const sendMessage = useCallback(
    async (text: string, onAccepted: () => void) => {
      if (busy) return;
      const abort = new AbortController();
      controller.current = abort;
      const user = item({ role: "user", mode: "text", text });
      const assistant = item({ role: "assistant", mode: "text", status: "streaming" });
      setPhase("thinking");
      setFormError(null);
      setItems((current) => [...current, user, assistant]);
      const flags = { finished: false };
      let accepted = false;
      try {
        await sendText(text, conversationRef.current, {
          signal: abort.signal,
          onAccepted: () => {
            accepted = true;
            onAccepted();
          },
          onEvent: textHandlers(assistant.id, "text", flags),
        });
        if (!flags.finished) update(assistant.id, (current) => ({ ...current, status: "error", error: INTERRUPTED }));
      } catch (error) {
        if (abort.signal.aborted) return;
        if (!accepted) {
          setItems((current) => current.filter((entry) => entry.id !== user.id && entry.id !== assistant.id));
          setFormError(describeSendError(error));
        } else update(assistant.id, (current) => ({ ...current, status: "error", error: INTERRUPTED }));
      } finally {
        if (controller.current === abort) controller.current = null;
        if (!abort.signal.aborted) setPhase("idle");
        void refreshList();
      }
    },
    [busy, refreshList, textHandlers, update],
  );

  /** Aplica a resposta JSON de um turno de áudio (primeira fala ou retomada). */
  const applyAudioTurn = useCallback(
    (turn: AudioTurn, userId: string | null) => {
      setConversationId(turn.conversationId);
      if (userId !== null && turn.userTranscript !== null) {
        const transcript = turn.userTranscript;
        update(userId, (current) => ({ ...current, text: transcript, status: "done" }));
      }
      const url = audioUrlOf(turn.audio);
      if (url !== null) urls.current.push(url);
      setItems((current) => [
        ...current,
        item({ role: "assistant", mode: "audio", text: turn.text, audioUrl: url, warning: turn.warning ?? null, autoPlay: url !== null }),
      ]);
      if (turn.approvals.length > 0) setApprovals((current) => [...current, ...turn.approvals.map((view) => ({ ...view, mode: "audio" as const }))]);
    },
    [update],
  );

  const sendVoice = useCallback(
    async (recording: Blob) => {
      if (busy) return;
      const abort = new AbortController();
      controller.current = abort;
      const user = item({ role: "user", mode: "audio", status: "pending" });
      setPhase("audio");
      setFormError(null);
      setFailedRecording(null);
      setItems((current) => [...current, user]);
      try {
        applyAudioTurn(await sendAudio(recording, conversationRef.current, abort.signal), user.id);
      } catch (error) {
        if (abort.signal.aborted) return;
        setItems((current) => current.filter((entry) => entry.id !== user.id));
        setFailedRecording(recording);
        setFormError(describeSendError(error));
      } finally {
        if (controller.current === abort) controller.current = null;
        if (!abort.signal.aborted) setPhase("idle");
        void refreshList();
      }
    },
    [applyAudioTurn, busy, refreshList],
  );

  const decide = useCallback(
    async (approval: ApprovalView, decision: "approve" | "reject") => {
      if (busy) return;
      const abort = new AbortController();
      controller.current = abort;
      setFormError(null);
      setPhase(approval.mode === "audio" ? "audio" : "thinking");
      try {
        if (approval.mode === "audio") {
          const turn = await decideAudio(approval.approvalId, decision, abort.signal);
          setApprovals((current) => current.filter((entry) => entry.approvalId !== approval.approvalId));
          applyAudioTurn(turn, null);
        } else {
          const assistant = item({ role: "assistant", mode: "text", status: "streaming" });
          const flags = { finished: false };
          let accepted = false;
          await decideText(approval.approvalId, decision, {
            signal: abort.signal,
            onAccepted: () => {
              accepted = true;
              setApprovals((current) => current.filter((entry) => entry.approvalId !== approval.approvalId));
              setItems((current) => [...current, assistant]);
            },
            onEvent: textHandlers(assistant.id, "text", flags),
          });
          if (accepted && !flags.finished) update(assistant.id, (current) => ({ ...current, status: "error", error: INTERRUPTED }));
        }
      } catch (error) {
        if (!abort.signal.aborted) setFormError(describeSendError(error));
      } finally {
        if (controller.current === abort) controller.current = null;
        if (!abort.signal.aborted) setPhase("idle");
        void refreshList();
      }
    },
    [applyAudioTurn, busy, refreshList, textHandlers, update],
  );

  const open = useCallback(
    async (id: string) => {
      controller.current?.abort();
      controller.current = null;
      setPhase("idle");
      setFormError(null);
      try {
        const detail = await getConversation(id);
        setConversationId(id);
        setItems(detail.messages.map((message) => item({ role: message.role, mode: message.mode, text: message.content })));
        setApprovals(detail.pendingApprovals);
      } catch (error) {
        setFormError(describeSendError(error));
      }
    },
    [],
  );

  const reset = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setPhase("idle");
    setFormError(null);
    setConversationId(null);
    setItems([]);
    setApprovals([]);
    setFailedRecording(null);
  }, []);

  return { conversationId, items, approvals, phase, busy, formError, setFormError, failedRecording, discardFailedRecording: () => setFailedRecording(null), sendMessage, sendVoice, decide, open, reset };
}
