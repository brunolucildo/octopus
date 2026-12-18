import { Logger } from '@nestjs/common';
import type { RunTelemetryEvent } from '../domain/visualization.js';
import { RunTelemetryHub } from './run-telemetry-hub.js';

const at = '2026-12-17T12:00:00.000Z';
const started = (agentId: string, runId: string): RunTelemetryEvent => ({
  agentId,
  runId,
  type: 'run.started',
  occurredAt: at,
  payload: { origin: 'manual', resumed: false },
});
const step = (agentId: string, runId: string, reasoning: string): RunTelemetryEvent => ({
  agentId,
  runId,
  type: 'run.step',
  occurredAt: at,
  payload: { iteration: 1, decision: 'tool_calls', reasoning, toolIds: [] },
});
const completed = (agentId: string, runId: string): RunTelemetryEvent => ({
  agentId,
  runId,
  type: 'run.completed',
  occurredAt: at,
  payload: { durationMs: 10, iterations: 1, stopReason: 'goal_achieved' },
});

describe('RunTelemetryHub', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('entrega cada evento a todos os assinantes até eles saírem', () => {
    const hub = new RunTelemetryHub();
    const a = vi.fn();
    const b = vi.fn();
    const stopA = hub.subscribe(a);
    hub.subscribe(b);

    hub.publish(started('x', 'r1'));
    stopA();
    hub.publish(completed('x', 'r1'));

    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
    expect(hub.subscriberCount).toBe(1);
  });

  it('acompanha o run vivo de cada agente e o esquece no desfecho', () => {
    const hub = new RunTelemetryHub();

    hub.publish(started('x', 'r1'));
    expect(hub.liveRunOf('x')).toEqual({ runId: 'r1', reasoning: null });

    hub.publish(step('x', 'r1', 'Pensando.'));
    expect(hub.liveRunOf('x')).toEqual({ runId: 'r1', reasoning: 'Pensando.' });
    expect(hub.liveRunOf('y')).toBeNull();

    hub.publish(completed('x', 'r1'));
    expect(hub.liveRunOf('x')).toBeNull();
  });

  it('o fim de um run antigo não apaga o run mais novo do mesmo agente', () => {
    const hub = new RunTelemetryHub();
    hub.publish(started('x', 'r1'));
    hub.publish(started('x', 'r2'));

    hub.publish(completed('x', 'r1'));

    expect(hub.liveRunOf('x')).toEqual({ runId: 'r2', reasoning: null });
  });

  it('um assinante que lança não impede os outros', () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const hub = new RunTelemetryHub();
    const after = vi.fn();
    hub.subscribe(() => {
      throw new Error('quebrado');
    });
    hub.subscribe(after);

    hub.publish(started('x', 'r1'));

    expect(after).toHaveBeenCalledTimes(1);
  });
});
