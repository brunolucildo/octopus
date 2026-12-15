/** Lê um cookie do cabeçalho `Cookie` sem dependência; texto vazio quando ausente ou malformado. */
export function readCookie(header: string | undefined, name: string): string {
  if (header === undefined || header === '') return '';
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return '';
    }
  }
  return '';
}
