export type DiffLines = { left: ReadonlySet<number>; right: ReadonlySet<number> };

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * Linhas em que o GitHub aceita comentário: no lado novo (`RIGHT`) as adicionadas e as de contexto; no antigo
 * (`LEFT`) as removidas e as de contexto. Vem do `patch` do arquivo; sem patch, nenhuma linha é válida.
 */
export function commentableLines(patch: string | null): DiffLines {
  const left = new Set<number>();
  const right = new Set<number>();
  if (patch === null) return { left, right };

  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  for (const line of patch.split('\n')) {
    const header = HUNK_HEADER.exec(line);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk || line.startsWith('\\')) continue;
    if (line.startsWith('+')) {
      right.add(newLine);
      newLine += 1;
    } else if (line.startsWith('-')) {
      left.add(oldLine);
      oldLine += 1;
    } else {
      left.add(oldLine);
      right.add(newLine);
      oldLine += 1;
      newLine += 1;
    }
  }
  return { left, right };
}
