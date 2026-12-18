import type { RunTelemetryEvent } from '../../domain/visualization.js';

/** Saída da telemetria dos runs (spec 0018). Publicar nunca falha nem atrasa o run. */
export interface RunTelemetry {
  publish(event: RunTelemetryEvent): void;
}

export const RUN_TELEMETRY = Symbol('RUN_TELEMETRY');

/** Telemetria que não envia nada (testes e quem não liga a visualização). */
export const NO_RUN_TELEMETRY: RunTelemetry = { publish: () => undefined };
