import { clipText } from '../step-text.js';

/** Cada página serializada cabe em `maxResultChars` da tool (12 000), com folga para o envelope e o escape. */
export const PULL_REQUEST_PAGE_CHARS = 11_000;
const PATCH_CHUNK_CHARS = 5_500;
const BODY_CHARS = 1_500;
const ENVELOPE_CHARS = 300;
/** Orçamento do índice de arquivos da página 1; acima disso o índice é cortado e marcado. */
const INDEX_CHARS = 3_500;

export type PullRequestFileData = {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string | null;
};

export type PullRequestData = {
  number: number;
  title: string;
  body: string;
  author: string;
  state: string;
  draft: boolean;
  baseRef: string;
  headRef: string;
  headSha: string;
  files: readonly PullRequestFileData[];
};

type Piece = {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  part?: number;
  parts?: number;
  patch: string | null;
  note?: string;
};

export type PullRequestPage = {
  page: number;
  pages: number;
  hasMore: boolean;
  pullRequest?: {
    number: number;
    title: string;
    body: string;
    author: string;
    state: string;
    draft: boolean;
    baseRef: string;
    headRef: string;
    headSha: string;
    changedFiles: number;
    additions: number;
    deletions: number;
    /** Um item por arquivo alterado ("status +adições -remoções caminho"), para escolher o que ler com `paths`. */
    index: string[];
    indexTruncated?: boolean;
  };
  /** Caminhos de `paths` que não estão no PR. */
  unknownPaths?: string[];
  files: Piece[];
};

export type PaginateOptions = {
  /** Só estes arquivos entram nas páginas; o resumo e o índice continuam descrevendo o PR inteiro. */
  paths?: readonly string[];
};

const GENERATED_FILE = /(^|\/)(bun\.lockb?|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|[^/]+\.tsbuildinfo|[^/]+\.min\.(js|css)|[^/]+\.map)$|(^|\/)(dist|node_modules|\.turbo|\.next)\//;

/** Lockfiles e artefatos gerados: o diff não ajuda a revisar e consome as páginas. */
export function isGeneratedFile(path: string): boolean {
  return GENERATED_FILE.test(path);
}

const escapedLength = (text: string): number => JSON.stringify(text).length - 2;

/** Divide o patch em trechos que, já escapados em JSON, cabem em `PATCH_CHUNK_CHARS`, sempre em limite de linha. */
function chunkPatch(patch: string): string[] {
  const chunks: string[] = [];
  let current = '';
  let size = 0;
  for (const rawLine of patch.split('\n')) {
    // Linha maior que o trecho é cortada à força.
    for (let offset = 0; offset === 0 || offset < rawLine.length; offset += PATCH_CHUNK_CHARS / 2) {
      const line = `${rawLine.slice(offset, offset + PATCH_CHUNK_CHARS / 2)}${offset + PATCH_CHUNK_CHARS / 2 >= rawLine.length ? '\n' : ''}`;
      const lineSize = escapedLength(line);
      if (size + lineSize > PATCH_CHUNK_CHARS && current !== '') {
        chunks.push(current);
        current = '';
        size = 0;
      }
      current += line;
      size += lineSize;
    }
  }
  if (current !== '') chunks.push(current);
  return chunks.length === 0 ? [''] : chunks;
}

function toPieces(files: readonly PullRequestFileData[]): Piece[] {
  return files.flatMap((file): Piece[] => {
    const base = { path: file.path, status: file.status, additions: file.additions, deletions: file.deletions };
    if (isGeneratedFile(file.path)) {
      return [{ ...base, patch: null, note: 'Arquivo gerado ou lockfile; diff omitido.' }];
    }
    if (file.patch === null) {
      return [{ ...base, patch: null, note: 'Sem diff disponível (arquivo binário ou grande demais).' }];
    }
    const chunks = chunkPatch(file.patch);
    return chunks.map((chunk, index) => ({
      ...base,
      ...(chunks.length > 1 ? { part: index + 1, parts: chunks.length } : {}),
      patch: chunk.endsWith('\n') ? chunk.slice(0, -1) : chunk,
    }));
  });
}

function buildIndex(files: readonly PullRequestFileData[]): { index: string[]; truncated: boolean } {
  const index: string[] = [];
  let size = 0;
  for (const file of files) {
    const entry = `${file.status} +${file.additions} -${file.deletions} ${file.path}`;
    size += escapedLength(entry) + 3;
    if (size > INDEX_CHARS) return { index, truncated: true };
    index.push(entry);
  }
  return { index, truncated: false };
}

function summarize(pr: PullRequestData): NonNullable<PullRequestPage['pullRequest']> {
  const { index, truncated } = buildIndex(pr.files);
  return {
    number: pr.number,
    title: pr.title,
    body: clipText(pr.body, BODY_CHARS),
    author: pr.author,
    state: pr.state,
    draft: pr.draft,
    baseRef: pr.baseRef,
    headRef: pr.headRef,
    headSha: pr.headSha,
    changedFiles: pr.files.length,
    additions: pr.files.reduce((sum, file) => sum + file.additions, 0),
    deletions: pr.files.reduce((sum, file) => sum + file.deletions, 0),
    index,
    ...(truncated ? { indexTruncated: true } : {}),
  };
}

/** Distribui o diff em páginas de tamanho limitado; a primeira leva também os dados do PR. */
export function paginatePullRequest(pr: PullRequestData, options: PaginateOptions = {}): PullRequestPage[] {
  const summary = summarize(pr);
  const wanted = options.paths === undefined ? null : new Set(options.paths);
  const known = new Set(pr.files.map((file) => file.path));
  const unknownPaths = [...(wanted ?? [])].filter((path) => !known.has(path));
  const pieces = toPieces(wanted === null ? pr.files : pr.files.filter((file) => wanted.has(file.path)));
  const pages: Piece[][] = [[]];
  let used = JSON.stringify(summary).length + ENVELOPE_CHARS;

  for (const piece of pieces) {
    const size = JSON.stringify(piece).length + 1;
    const current = pages[pages.length - 1] ?? [];
    if (used + size > PULL_REQUEST_PAGE_CHARS && current.length > 0) {
      pages.push([piece]);
      used = ENVELOPE_CHARS + size;
    } else {
      current.push(piece);
      pages[pages.length - 1] = current;
      used += size;
    }
  }

  return pages.map((files, index) => ({
    page: index + 1,
    pages: pages.length,
    hasMore: index + 1 < pages.length,
    ...(index === 0 ? { pullRequest: summary } : {}),
    ...(unknownPaths.length > 0 ? { unknownPaths } : {}),
    files,
  }));
}
