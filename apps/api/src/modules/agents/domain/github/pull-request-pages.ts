import { clipText } from '../step-text.js';

/** Cada página serializada cabe em `maxResultChars` da tool (12 000), com folga para o envelope e o escape. */
export const PULL_REQUEST_PAGE_CHARS = 11_000;
const PATCH_CHUNK_CHARS = 5_500;
const BODY_CHARS = 1_500;
const ENVELOPE_CHARS = 300;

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
  };
  files: Piece[];
};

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

function summarize(pr: PullRequestData): NonNullable<PullRequestPage['pullRequest']> {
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
  };
}

/** Distribui o diff em páginas de tamanho limitado; a primeira leva também os dados do PR. */
export function paginatePullRequest(pr: PullRequestData): PullRequestPage[] {
  const summary = summarize(pr);
  const pieces = toPieces(pr.files);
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
    files,
  }));
}
