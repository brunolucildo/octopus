import { useCallback, useEffect, useRef, useState } from "react";

export const MAX_RECORDING_SECONDS = 120;

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export type RecorderState = "idle" | "requesting" | "recording";

export function isRecordingSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.MediaRecorder !== "undefined" &&
    typeof navigator !== "undefined" &&
    navigator.mediaDevices?.getUserMedia !== undefined
  );
}

function pickMimeType(): string | undefined {
  return MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported?.(type));
}

function describeMicError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Permissão do microfone negada. Libere o microfone no navegador ou use o texto.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "Nenhum microfone foi encontrado. Conecte um ou use o texto.";
  }
  return "Não foi possível acessar o microfone. Use o texto.";
}

type Options = {
  /** Gravação concluída (parar e enviar, ou o limite de 120 s). Cancelar não chama. */
  onFinish: (audio: Blob) => void;
  maxSeconds?: number;
};

/**
 * Gravação por `MediaRecorder` (spec 0022, R18): pede a permissão, conta o tempo, mede o nível do áudio, limita a
 * 120 s e permite cancelar (descarta). O chat em texto segue funcionando se algo aqui falhar.
 */
export function useRecorder({ onFinish, maxSeconds = MAX_RECORDING_SECONDS }: Options) {
  const [state, setState] = useState<RecorderState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const discard = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const frame = useRef<number | null>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  const cleanup = useCallback(() => {
    if (timer.current !== null) clearInterval(timer.current);
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    timer.current = null;
    frame.current = null;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    void audioContext.current?.close().catch(() => undefined);
    audioContext.current = null;
    recorder.current = null;
    setLevel(0);
    setSeconds(0);
    setState("idle");
  }, []);

  const finish = useCallback(() => {
    const active = recorder.current;
    if (active === null || active.state === "inactive") return;
    active.stop();
  }, []);

  const start = useCallback(async () => {
    if (state !== "idle") return;
    if (!isRecordingSupported()) {
      setError("Este navegador não grava áudio. Use o texto.");
      return;
    }
    setError(null);
    setState("requesting");
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (cause) {
      setError(describeMicError(cause));
      setState("idle");
      return;
    }
    stream.current = media;
    chunks.current = [];
    discard.current = false;
    const mimeType = pickMimeType();
    let active: MediaRecorder;
    try {
      active = new MediaRecorder(media, mimeType === undefined ? undefined : { mimeType });
    } catch {
      media.getTracks().forEach((track) => track.stop());
      stream.current = null;
      setError("Este navegador não grava áudio. Use o texto.");
      setState("idle");
      return;
    }
    recorder.current = active;
    active.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.current.push(event.data);
    };
    active.onstop = () => {
      const type = active.mimeType || mimeType || "audio/webm";
      const blob = new Blob(chunks.current, { type });
      const dropped = discard.current;
      cleanup();
      if (!dropped && blob.size > 0) onFinishRef.current(blob);
    };
    active.start();
    setState("recording");

    const startedAt = Date.now();
    timer.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setSeconds(elapsed);
      if (elapsed >= maxSeconds) finish();
    }, 250);

    // Nível do áudio: opcional (sem AudioContext o timer basta).
    try {
      const Context = window.AudioContext;
      if (Context !== undefined) {
        const context = new Context();
        audioContext.current = context;
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        context.createMediaStreamSource(media).connect(analyser);
        const samples = new Uint8Array(analyser.frequencyBinCount);
        const measure = () => {
          analyser.getByteTimeDomainData(samples);
          let peak = 0;
          for (const value of samples) peak = Math.max(peak, Math.abs(value - 128));
          setLevel(Math.min(1, peak / 64));
          frame.current = requestAnimationFrame(measure);
        };
        measure();
      }
    } catch {
      // Sem medidor de nível; a gravação continua.
    }
  }, [cleanup, finish, maxSeconds, state]);

  const cancel = useCallback(() => {
    const active = recorder.current;
    discard.current = true;
    if (active !== null && active.state !== "inactive") active.stop();
    else cleanup();
  }, [cleanup]);

  // Sair da tela solta o microfone.
  useEffect(
    () => () => {
      discard.current = true;
      const active = recorder.current;
      if (active !== null && active.state !== "inactive") active.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
      if (timer.current !== null) clearInterval(timer.current);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  return { state, seconds, level, error, supported: isRecordingSupported(), start, stop: finish, cancel, clearError: () => setError(null) };
}
