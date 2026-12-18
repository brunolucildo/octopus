import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api-client";
import { sendChatMessage, type ChatStreamEvent } from "./api";

export type UserMessage = { id: string; role: "user"; text: string };

/** `routing` até o `route`; `responding` até o desfecho; `done`/`error` no fim. */
export type AssistantStatus = "routing" | "responding" | "done" | "error";

export type AssistantMessage = {
  id: string;
  role: "assistant";
  agentName: string | null;
  text: string;
  status: AssistantStatus;
  error: string | null;
  runId: string | null;
};

/** Mensagem local (ex.: `/ajuda`, spec 0021): só existe nesta aba e nunca vai à API. */
export type SystemMessage = { id: string; role: "system"; text: string };

export type ChatMessage = UserMessage | AssistantMessage | SystemMessage;

const INTERRUPTED_MESSAGE =
  "A conexão foi interrompida antes do fim da resposta. Envie a mensagem de novo para tentar outra vez.";

function newId(): string {
  return crypto.randomUUID();
}

/** Mensagem de erro de uma recusa antes do stream, com a espera do `429` quando houver. */
export function describeSendError(error: unknown): string {
  if (!(error instanceof ApiError)) return "Não foi possível enviar a mensagem. Tente novamente.";
  if (error.retryAfterSeconds !== undefined) {
    return `${error.message} Tente novamente em ${error.retryAfterSeconds} s.`;
  }
  return error.message;
}

function applyEvent(message: AssistantMessage, event: ChatStreamEvent): AssistantMessage {
  switch (event.type) {
    case "route":
      return { ...message, agentName: event.agentName, status: "responding" };
    case "delta":
      return { ...message, text: message.text + event.text };
    case "done":
      return { ...message, status: "done", runId: event.runId, text: event.output ?? message.text };
    case "error":
      return { ...message, status: "error", error: event.message };
  }
}

/**
 * Conversa do chat (spec 0019): vive só nesta aba e cada envio é um run independente (R19). Recusas antes do
 * stream não entram na conversa: viram `formError` e o texto digitado fica no campo (R14).
 */
export function useChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);

  // Sair da tela só para a leitura: o run continua no servidor e é gravado (R22).
  useEffect(() => () => controller.current?.abort(), []);

  const updateAssistant = useCallback((id: string, update: (message: AssistantMessage) => AssistantMessage) => {
    setMessages((current) =>
      current.map((message) => (message.id === id && message.role === "assistant" ? update(message) : message)),
    );
  }, []);

  /** Envia a mensagem; `onAccepted` roda quando a API aceita (hora de limpar o campo). */
  const send = useCallback(
    async (text: string, onAccepted: () => void) => {
      if (busy) return;
      const abort = new AbortController();
      controller.current = abort;
      const userId = newId();
      const assistantId = newId();
      setBusy(true);
      setFormError(null);
      setMessages((current) => [
        ...current,
        { id: userId, role: "user", text },
        { id: assistantId, role: "assistant", agentName: null, text: "", status: "routing", error: null, runId: null },
      ]);

      let accepted = false;
      let finished = false;
      try {
        await sendChatMessage(text, {
          signal: abort.signal,
          onAccepted: () => {
            accepted = true;
            onAccepted();
          },
          onEvent: (event) => {
            if (event.type === "done" || event.type === "error") finished = true;
            updateAssistant(assistantId, (message) => applyEvent(message, event));
          },
        });
        if (!finished) {
          updateAssistant(assistantId, (message) => ({ ...message, status: "error", error: INTERRUPTED_MESSAGE }));
        }
      } catch (error) {
        if (abort.signal.aborted) return;
        if (!accepted) {
          setMessages((current) => current.filter((message) => message.id !== userId && message.id !== assistantId));
          setFormError(describeSendError(error));
        } else {
          updateAssistant(assistantId, (message) => ({ ...message, status: "error", error: INTERRUPTED_MESSAGE }));
        }
      } finally {
        if (controller.current === abort) controller.current = null;
        if (!abort.signal.aborted) setBusy(false);
      }
    },
    [busy, updateAssistant],
  );

  /** `/limpar` (spec 0021, R7): aborta a leitura em curso (o run segue no servidor) e volta ao estado inicial. */
  const clear = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setBusy(false);
    setFormError(null);
    setMessages([]);
  }, []);

  /** Acrescenta uma mensagem local sem alterar a resposta em andamento (spec 0021, R7). */
  const addLocalMessage = useCallback((text: string) => {
    setMessages((current) => [...current, { id: newId(), role: "system", text }]);
  }, []);

  return { messages, formError, busy, send, clear, addLocalMessage };
}
