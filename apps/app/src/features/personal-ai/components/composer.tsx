import { Mic, SendHorizontal, Square, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { MAX_RECORDING_SECONDS, useRecorder } from "../use-recorder";

type Props = {
  busy: boolean;
  formError: string | null;
  failedRecording: Blob | null;
  /** Texto sugerido (clique numa sugestão): vai ao campo sem enviar. */
  draftSeed: { text: string; nonce: number } | null;
  onSendText: (text: string, onAccepted: () => void) => void;
  onSendVoice: (recording: Blob) => void;
  onDiscardRecording: () => void;
};

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Entrada por texto (Enter envia, Shift+Enter quebra linha) ou voz (parar e enviar, cancelar, 120 s) — R18. */
export function Composer({ busy, formError, failedRecording, draftSeed, onSendText, onSendVoice, onDiscardRecording }: Props) {
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const recorder = useRecorder({ onFinish: onSendVoice });
  const recording = recorder.state === "recording";

  useEffect(() => {
    if (draftSeed === null) return;
    setText(draftSeed.text);
    field.current?.focus();
  }, [draftSeed]);

  // Atalhos de gravação: Alt+M liga/para-e-envia; Esc cancela.
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.altKey && event.key.toLowerCase() === "m") {
        event.preventDefault();
        if (recorder.state === "recording") recorder.stop();
        else if (!busy) void recorder.start();
      } else if (event.key === "Escape" && recorder.state === "recording") {
        recorder.cancel();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, recorder]);

  function submit() {
    const value = text.trim();
    if (value === "" || busy) return;
    onSendText(value, () => setText(""));
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  const error = recorder.error ?? formError;

  return (
    <form
      className="pai-composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {error !== null && (
        <p role="alert" className="pai-error">
          {error}
        </p>
      )}
      {failedRecording !== null && (
        <p className="pai-note">
          Sua gravação foi guardada.{" "}
          <button type="button" className="pai-link-btn" disabled={busy} onClick={() => onSendVoice(failedRecording)}>
            Reenviar gravação
          </button>{" "}
          <button type="button" className="pai-link-btn" onClick={onDiscardRecording}>
            Descartar
          </button>
        </p>
      )}
      {recording ? (
        <div className="pai-recording" role="group" aria-label="Gravando áudio">
          <span className="pai-rec-dot" aria-hidden="true" />
          <span className="pai-rec-time" aria-label={`Gravando há ${recorder.seconds} segundos`}>
            {clock(recorder.seconds)} / {clock(MAX_RECORDING_SECONDS)}
          </span>
          <span className="pai-meter" aria-hidden="true">
            <span style={{ transform: `scaleX(${Math.max(0.04, recorder.level)})` }} />
          </span>
          <button type="button" className="pai-btn" onClick={recorder.cancel} aria-keyshortcuts="Escape">
            <X aria-hidden="true" size={16} /> Cancelar
          </button>
          <button type="button" className="pai-btn pai-btn-primary" onClick={recorder.stop} aria-keyshortcuts="Alt+M">
            <Square aria-hidden="true" size={16} /> Parar e enviar
          </button>
        </div>
      ) : (
        <div className="pai-input-row">
          <label htmlFor="pai-message" className="pai-sr">
            Mensagem
          </label>
          <textarea
            id="pai-message"
            ref={field}
            className="pai-field"
            rows={2}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Escreva sua mensagem (Enter envia, Shift+Enter quebra a linha)"
            maxLength={10_000}
          />
          <button
            type="button"
            className="pai-btn pai-icon-btn"
            aria-label="Gravar mensagem de voz"
            aria-pressed={false}
            aria-keyshortcuts="Alt+M"
            title={recorder.supported ? "Gravar voz (Alt+M)" : "Este navegador não grava áudio"}
            disabled={busy || recorder.state === "requesting" || !recorder.supported}
            onClick={() => void recorder.start()}
          >
            <Mic aria-hidden="true" size={20} />
          </button>
          <button type="submit" className="pai-btn pai-btn-primary pai-icon-btn" aria-label="Enviar" disabled={busy || text.trim() === ""}>
            <SendHorizontal aria-hidden="true" size={20} />
          </button>
        </div>
      )}
    </form>
  );
}
