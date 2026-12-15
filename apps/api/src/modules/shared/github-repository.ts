const REPOSITORY = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/** `owner/name` do repositório do GitHub; qualquer outra forma (ou vazio) é `null`, nunca um valor parcial. */
export function parseGithubRepository(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value || !REPOSITORY.test(value)) return null;
  const parts = value.split('/');
  return parts.some((part) => /^\.+$/.test(part)) ? null : value;
}
