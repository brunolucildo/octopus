import { CheckCircle2, CircleAlert, Clock, Loader2, RotateCw, Upload } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useUploadFileSource } from "../hooks";
import {
  formatBytes,
  RAG_ACCEPTED_EXTENSIONS,
  RAG_FILE_MAX_BYTES,
  RAG_MAX_FILES_PER_BATCH,
  validateFile,
} from "../types";

type UploadStatus = "queued" | "uploading" | "done" | "error";

type UploadItem = { id: number; file: File; status: UploadStatus; message: string | null };

const STATUS_LABEL: Record<UploadStatus, string> = {
  queued: "Na fila",
  uploading: "Enviando…",
  done: "Concluído",
  error: "Erro",
};

let nextItemId = 0;

function StatusIcon({ status }: { status: UploadStatus }) {
  if (status === "uploading")
    return <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />;
  if (status === "done") return <CheckCircle2 className="size-4 text-primary" aria-hidden="true" />;
  if (status === "error")
    return <CircleAlert className="size-4 text-destructive" aria-hidden="true" />;
  return <Clock className="size-4 text-muted-foreground" aria-hidden="true" />;
}

/**
 * Seleciona (ou arrasta) arquivos e os envia **um por vez**, com status individual: o erro de um não
 * cancela os outros e cada falha pode ser tentada de novo. A validação do cliente é só um atalho.
 */
export function FileSourcesUploader() {
  const upload = useUploadFileSource();
  const inputRef = useRef<HTMLInputElement>(null);
  // Encadeia os envios: um arquivo só começa quando o anterior terminou, mesmo com novas seleções no meio.
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const [items, setItems] = useState<UploadItem[]>([]);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  function update(id: number, patch: Partial<UploadItem>) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  async function send(item: UploadItem) {
    update(item.id, { status: "uploading", message: null });
    try {
      await upload.mutateAsync(item.file);
      update(item.id, { status: "done" });
    } catch (cause) {
      update(item.id, {
        status: "error",
        message: cause instanceof Error ? cause.message : "Não foi possível enviar o arquivo.",
      });
    }
  }

  function enqueue(item: UploadItem) {
    queueRef.current = queueRef.current.then(() => send(item));
  }

  function addFiles(files: File[]) {
    if (files.length === 0) return;
    if (files.length > RAG_MAX_FILES_PER_BATCH) {
      setSelectionError(`No máximo ${RAG_MAX_FILES_PER_BATCH} arquivos por vez.`);
      return;
    }
    setSelectionError(null);

    const added = files.map((file): UploadItem => {
      const problem = validateFile(file);
      return {
        id: nextItemId++,
        file,
        status: problem === null ? "queued" : "error",
        message: problem,
      };
    });
    setItems((current) => [...current, ...added]);
    for (const item of added) if (item.status === "queued") enqueue(item);
  }

  function retry(item: UploadItem) {
    update(item.id, { status: "queued", message: null });
    enqueue({ ...item, status: "queued" });
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    addFiles(Array.from(event.dataTransfer.files));
  }

  const busy = items.some((item) => item.status === "queued" || item.status === "uploading");

  return (
    <div className="flex flex-col gap-4">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={cn(
          "flex flex-col items-start gap-3 rounded-lg border border-dashed px-4 py-6 transition-colors",
          dragging && "border-primary bg-accent/40",
        )}
      >
        <p className="text-sm text-muted-foreground">
          Arraste arquivos para cá ou selecione até {RAG_MAX_FILES_PER_BATCH} por vez. Formatos:{" "}
          <span translate="no" className="font-mono text-[0.8125rem] text-foreground">
            {RAG_ACCEPTED_EXTENSIONS.join(" ")}
          </span>
          , até {formatBytes(RAG_FILE_MAX_BYTES)} cada.
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={RAG_ACCEPTED_EXTENSIONS.join(",")}
          className="sr-only"
          tabIndex={-1}
          aria-label="Selecionar arquivos"
          onChange={(event) => {
            addFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        <Button type="button" variant="outline" onClick={() => inputRef.current?.click()}>
          <Upload aria-hidden="true" />
          Selecionar arquivos
        </Button>
        {selectionError && (
          <p role="alert" className="text-sm text-destructive">
            {selectionError}
          </p>
        )}
      </div>

      {items.length > 0 && (
        <div className="flex flex-col gap-2">
          <ul aria-live="polite" aria-label="Envios" className="divide-y rounded-lg border">
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                <StatusIcon status={item.status} />
                <span className="min-w-0 flex-1 basis-40">
                  <span className="block truncate text-sm font-medium wrap-anywhere" translate="no">
                    {item.file.name}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {STATUS_LABEL[item.status]} · {formatBytes(item.file.size)}
                    {item.message ? ` — ${item.message}` : ""}
                  </span>
                </span>
                {item.status === "error" && validateFile(item.file) === null && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => retry(item)}>
                    <RotateCw aria-hidden="true" />
                    Tentar de novo
                    <span className="sr-only">: {item.file.name}</span>
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setItems([])}
            >
              Limpar lista
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
