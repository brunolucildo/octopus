import { useEffect, useRef } from "react";
import { Markdown } from "@/components/markdown";
import type { ChatItem } from "../use-personal-chat";

function ReplyAudio({ url, autoPlay }: { url: string; autoPlay: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    // Só depois de um gesto (o envio por voz); se o navegador recusar, os controles seguem à mão.
    if (autoPlay) void Promise.resolve(ref.current?.play()).catch(() => undefined);
  }, [autoPlay, url]);
  return <audio ref={ref} controls src={url} className="pai-audio" aria-label="Resposta em áudio" />;
}

function Bubble({ entry }: { entry: ChatItem }) {
  const mine = entry.role === "user";
  return (
    <li className={`pai-msg ${mine ? "pai-msg-user" : "pai-msg-agent"}`}>
      <span className="pai-msg-who">{mine ? "Você" : "Personal AI"}{entry.mode === "audio" ? " · voz" : ""}</span>
      {entry.status === "pending" ? (
        <p className="pai-muted">Transcrevendo…</p>
      ) : mine ? (
        <p className="pai-msg-text">{entry.text}</p>
      ) : entry.text !== "" ? (
        <Markdown className="pai-md">{entry.text}</Markdown>
      ) : null}
      {entry.audioUrl !== null && <ReplyAudio url={entry.audioUrl} autoPlay={entry.autoPlay} />}
      {entry.warning !== null && <p className="pai-note">{entry.warning}</p>}
      {entry.status === "error" && (
        <p role="alert" className="pai-error">
          {entry.error ?? "Não foi possível concluir a resposta."}
        </p>
      )}
    </li>
  );
}

const SUGGESTIONS = [
  "Crie uma tabela de despesas e registre uma de R$ 50 em almoço.",
  "Pesquise na web as novidades de TypeScript e guarde um resumo.",
  "Lembre que prefiro respostas curtas, em tópicos.",
];

type Props = {
  items: readonly ChatItem[];
  status: string;
  onSuggestion: (text: string) => void;
};

export function MessageList({ items, status, onSuggestion }: Props) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [items, status]);

  return (
    <div className="pai-log-wrap">
      {items.length === 0 && (
        <div className="pai-empty">
          <h2 className="pai-display">Olá. Em que posso ajudar?</h2>
          <p className="pai-muted">
            Converso por texto ou voz, organizo dados em tabelas só minhas, pesquiso na web e lembro do que você me ensina.
          </p>
          <ul className="pai-suggestions">
            {SUGGESTIONS.map((suggestion) => (
              <li key={suggestion}>
                <button type="button" className="pai-chip" onClick={() => onSuggestion(suggestion)}>
                  {suggestion}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ol role="log" aria-label="Conversa" aria-relevant="additions text" className="pai-log">
        {items.map((entry) => (
          <Bubble key={entry.id} entry={entry} />
        ))}
      </ol>
      <p role="status" aria-live="polite" className="pai-status">
        {status}
      </p>
      <div ref={end} />
    </div>
  );
}
