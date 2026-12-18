import { Injectable, Logger } from '@nestjs/common';
import type { LiveRun, RunTelemetryEvent } from '../domain/visualization.js';
import type { RunTelemetry } from './ports/run-telemetry.js';

export type TelemetryListener = (event: RunTelemetryEvent) => void;

/**
 * Distribui a telemetria dos runs aos assinantes (o gateway WebSocket) dentro do processo e lembra os runs que
 * estão rodando agora, que ainda não estão gravados, para o estado base da cena (spec 0018, R16). Em memória:
 * com várias instâncias da API, cada uma só vê os próprios runs.
 */
@Injectable()
export class RunTelemetryHub implements RunTelemetry {
  private readonly logger = new Logger(RunTelemetryHub.name);
  private readonly listeners = new Set<TelemetryListener>();
  /** Run vivo por agente; se o agente tem dois runs ao mesmo tempo, vale o último que deu sinal. */
  private readonly live = new Map<string, LiveRun>();

  publish(event: RunTelemetryEvent): void {
    this.track(event);
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        // Um assinante com problema não derruba o run nem os outros assinantes; sem conteúdo no log.
        this.logger.warn(
          `Falha ao entregar telemetria: tipo=${event.type} erro=${error instanceof Error ? error.name : 'desconhecido'}`,
        );
      }
    }
  }

  subscribe(listener: TelemetryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  get subscriberCount(): number {
    return this.listeners.size;
  }

  /** Run em andamento do agente, se houver. */
  liveRunOf(agentId: string): LiveRun | null {
    return this.live.get(agentId) ?? null;
  }

  private track(event: RunTelemetryEvent): void {
    switch (event.type) {
      case 'run.started':
        this.live.set(event.agentId, { runId: event.runId, reasoning: null });
        return;
      case 'run.step':
        this.live.set(event.agentId, { runId: event.runId, reasoning: event.payload.reasoning });
        return;
      default:
        // Pausa e fim já estão gravados: o estado base lê do repositório.
        if (this.live.get(event.agentId)?.runId === event.runId) this.live.delete(event.agentId);
    }
  }
}
