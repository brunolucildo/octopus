import type { Agent } from './agent.js';
import type { RunOrigin, RunStep, RunSummary, StepDecision, StopReason } from './run.js';

/**
 * Visualização dos agentes (spec 0018): o estado que a cena mostra por agente e os eventos de telemetria que o
 * atualizam em tempo real. Nada aqui carrega entrada, saída, erro ou entrada de tool do run: só ids, estados e o
 * texto do passo, que já é gravado sem segredo e cortado (`sanitizeStepText`).
 */

export const VISUALIZATION_STATES = [
  'inactive',
  'idle',
  'running',
  'awaiting_approval',
  'completed',
  'failed',
] as const;
export type VisualizationState = (typeof VISUALIZATION_STATES)[number];

export const RUN_TELEMETRY_TYPES = [
  'run.started',
  'run.step',
  'run.awaiting_approval',
  'run.completed',
  'run.failed',
] as const;
export type RunTelemetryType = (typeof RUN_TELEMETRY_TYPES)[number];

export type RunStartedPayload = { origin: RunOrigin; resumed: boolean };
export type RunStepPayload = { iteration: number; decision: StepDecision; reasoning: string; toolIds: string[] };
export type RunAwaitingApprovalPayload = { iteration: number; toolIds: string[] };
export type RunFinishedPayload = { durationMs: number; iterations: number; stopReason: StopReason | null };

type Envelope<T extends RunTelemetryType, P> = {
  agentId: string;
  type: T;
  /** ISO-8601. */
  occurredAt: string;
  runId: string;
  payload: P;
};

/** Envelope de telemetria (R9): um evento por mudança do run, sempre com o `agentId` do agente. */
export type RunTelemetryEvent =
  | Envelope<'run.started', RunStartedPayload>
  | Envelope<'run.step', RunStepPayload>
  | Envelope<'run.awaiting_approval', RunAwaitingApprovalPayload>
  | Envelope<'run.completed', RunFinishedPayload>
  | Envelope<'run.failed', RunFinishedPayload>;

/**
 * Texto que a cena mostra como "o que o agente está pensando" num passo (R7): o `thought` gravado (já redigido e
 * cortado) ou, sem ele, um resumo da decisão.
 */
export function reasoningOf(step: Pick<RunStep, 'thought' | 'decision' | 'toolCalls'>): string {
  if (step.thought !== null && step.thought.trim() !== '') return step.thought;
  if (step.decision === 'final_answer') return 'Respondeu ao objetivo.';
  if (step.decision === 'tool_calls') {
    const tools = [...new Set(step.toolCalls.map((call) => call.toolId))];
    return tools.length > 0 ? `Chamou ${tools.join(', ')}.` : 'Pediu tools.';
  }
  return 'Passo interrompido sem decisão.';
}

/** Run em andamento conhecido só em memória (ainda não gravado): vem da telemetria. */
export type LiveRun = { runId: string; reasoning: string | null };

/**
 * Estado da cena (R6). Run vivo vence; depois o agente inativo; sem run, ocioso; com run, o status do último.
 */
export function visualizationStateOf(
  agent: Pick<Agent, 'status'>,
  lastRun: Pick<RunSummary, 'status'> | null,
  live: LiveRun | null,
): VisualizationState {
  if (live !== null) return 'running';
  if (agent.status === 'inactive') return 'inactive';
  if (lastRun === null) return 'idle';
  return lastRun.status;
}
