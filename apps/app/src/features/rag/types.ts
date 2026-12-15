import { z } from "zod";

/** Mesmos limites da API (spec 0011). A API continua sendo a fonte de verdade; aqui são só atalhos de UX. */
export const RAG_TEXT_MAX_CHARS = 200_000;
export const RAG_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const RAG_MAX_FILES_PER_BATCH = 10;
export const RAG_SOURCE_NAME_MAX_LENGTH = 120;
export const RAG_QUERY_MAX_LENGTH = 500;
export const RAG_ACCEPTED_EXTENSIONS = [".md", ".txt", ".pdf", ".doc", ".docx"] as const;

export const sourceSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** String de propósito: um tipo que o app não conhece aparece cru em vez de derrubar a lista. */
  type: z.string(),
  chunkCount: z.number().int().min(0),
  characters: z.number().int().min(0),
  createdAt: z.string(),
});

export const searchResultSchema = z.object({
  sourceId: z.string(),
  sourceName: z.string(),
  chunkIndex: z.number().int(),
  score: z.number(),
  text: z.string(),
});

export const searchResponseSchema = z.object({ results: z.array(searchResultSchema) });

export type Source = z.infer<typeof sourceSchema>;
export type SearchResult = z.infer<typeof searchResultSchema>;

const SOURCE_TYPE_LABELS: Readonly<Record<string, string>> = {
  text: "Texto colado",
  md: "Markdown",
  txt: "Texto (.txt)",
  pdf: "PDF",
  doc: "Word (.doc)",
  docx: "Word (.docx)",
};

export function sourceTypeLabel(type: string): string {
  return SOURCE_TYPE_LABELS[type] ?? type;
}

const sizeFormatter = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${sizeFormatter.format(bytes / 1024)} kB`;
  return `${sizeFormatter.format(bytes / (1024 * 1024))} MB`;
}

/** Validação de atalho no cliente (extensão, vazio e tamanho); `null` quando o arquivo pode ser enviado. */
export function validateFile(file: File): string | null {
  const dot = file.name.lastIndexOf(".");
  const extension = dot === -1 ? "" : file.name.slice(dot).toLowerCase();
  if (!(RAG_ACCEPTED_EXTENSIONS as readonly string[]).includes(extension)) {
    return "Formato não suportado. Envie .md, .txt, .pdf, .doc ou .docx.";
  }
  if (file.size === 0) return "O arquivo está vazio.";
  if (file.size > RAG_FILE_MAX_BYTES) {
    return `O arquivo passa de ${formatBytes(RAG_FILE_MAX_BYTES)}.`;
  }
  return null;
}
