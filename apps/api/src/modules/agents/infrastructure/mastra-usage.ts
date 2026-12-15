import type { ReportedUsage } from '../application/ports/reasoning-model.js';

function readCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

/**
 * Lê o uso de tokens do resultado da Mastra. Aceita os nomes `inputTokens`/`outputTokens` (AI SDK v5) e
 * `promptTokens`/`completionTokens` (v4); campo ausente vira `null` e o loop estima no lugar.
 */
export function readReportedUsage(result: { usage?: unknown }): ReportedUsage {
  const usage = result.usage;
  if (typeof usage !== 'object' || usage === null) return { inputTokens: null, outputTokens: null };
  const record = usage as Record<string, unknown>;
  return {
    inputTokens: readCount(record.inputTokens) ?? readCount(record.promptTokens),
    outputTokens: readCount(record.outputTokens) ?? readCount(record.completionTokens),
  };
}
