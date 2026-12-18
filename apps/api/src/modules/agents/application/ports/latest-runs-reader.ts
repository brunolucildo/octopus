import type { RunStep, RunSummary } from '../../domain/run.js';

/** Último run gravado de um agente com o último passo dele (só o que a visualização mostra). */
export type LatestRun = {
  run: RunSummary;
  lastStep: Pick<RunStep, 'thought' | 'decision' | 'toolCalls'> | null;
};

/** Leitura do estado base da visualização (spec 0018, R3): o run mais recente de cada agente, numa consulta só. */
export interface LatestRunsReader {
  findLatestPerAgent(): Promise<LatestRun[]>;
}

export const LATEST_RUNS_READER = Symbol('LATEST_RUNS_READER');
