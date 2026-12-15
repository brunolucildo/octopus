const dateTimeFormatter = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});

/** Formata uma data ISO 8601 para exibição em pt-BR; devolve o original se for inválida. */
export function formatDateTime(
  iso: string,
  formatter: Intl.DateTimeFormat = dateTimeFormatter,
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return formatter.format(date);
}

const secondsFormatter = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

/** Duração legível: "850 ms" abaixo de 1 s, depois "1,2 s". */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${secondsFormatter.format(ms / 1000)} s`;
}
