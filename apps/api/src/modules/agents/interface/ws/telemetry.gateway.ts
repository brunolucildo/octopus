import type { IncomingMessage } from 'node:http';
import { Inject, Logger, type OnModuleDestroy } from '@nestjs/common';
import { type OnGatewayConnection, type OnGatewayDisconnect, WebSocketGateway } from '@nestjs/websockets';
import type { WebSocket } from 'ws';
import {
  SESSION_AUTHENTICATOR,
  type SessionAuthenticator,
} from '../../../auth/application/ports/session-authenticator.js';
import { SESSION_COOKIE_NAME } from '../../../auth/domain/auth-config.js';
import { readCookie } from '../../../auth/interface/http/cookies.js';
import { ALLOWED_ORIGINS } from '../../../shared/cors-origins.js';
import { RunTelemetryHub } from '../../application/run-telemetry-hub.js';

/** Caminho do canal de telemetria, na mesma porta da API. */
export const TELEMETRY_PATH = '/agents/telemetry';

/** Fechamentos com significado para o app (4000–4999 é a faixa livre para aplicações). */
export const WS_CLOSE_UNAUTHORIZED = 4401;
export const WS_CLOSE_FORBIDDEN_ORIGIN = 4403;

/** A sessão pode ser revogada ou expirar com o socket aberto: é conferida de novo neste intervalo. */
export const SESSION_RECHECK_MS = 60_000;

/** Cliente que não lê o que recebe é desconectado antes de acumular mais que isto (eventos são pequenos). */
const MAX_BUFFERED_BYTES = 1_048_576;

type Client = { stop: () => void };

/**
 * Canal de telemetria dos runs (spec 0018, R8–R10). Só servidor → cliente: cada conexão autenticada recebe os
 * eventos de todos os agentes no envelope `{ agentId, type, occurredAt, runId, payload }` e filtra pelo que carregou.
 * Mensagens do cliente são ignoradas.
 */
@WebSocketGateway({ path: TELEMETRY_PATH, maxPayload: 1024 })
export class TelemetryGateway implements OnGatewayConnection<WebSocket>, OnGatewayDisconnect<WebSocket>, OnModuleDestroy {
  private readonly logger = new Logger(TelemetryGateway.name);
  private readonly clients = new Map<WebSocket, Client>();

  constructor(
    private readonly hub: RunTelemetryHub,
    @Inject(SESSION_AUTHENTICATOR) private readonly authenticator: SessionAuthenticator,
    @Inject(ALLOWED_ORIGINS) private readonly allowedOrigins: readonly string[],
  ) {}

  async handleConnection(socket: WebSocket, request: IncomingMessage): Promise<void> {
    // O navegador sempre manda `Origin` no WebSocket e não aplica CORS a ele: sem esta checagem, outro site
    // abriria o canal com o cookie do operador.
    if (!this.isOriginAllowed(request)) {
      socket.close(WS_CLOSE_FORBIDDEN_ORIGIN, 'Origem não permitida.');
      return;
    }

    const token = readCookie(request.headers.cookie, SESSION_COOKIE_NAME);
    const user = await this.authenticate(token);
    if (user === null) {
      socket.close(WS_CLOSE_UNAUTHORIZED, 'Sessão inválida.');
      return;
    }
    if (socket.readyState !== socket.OPEN) return;

    const unsubscribe = this.hub.subscribe((event) => {
      if (socket.readyState !== socket.OPEN) return;
      if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
        socket.terminate();
        return;
      }
      socket.send(JSON.stringify(event));
    });
    const recheck = setInterval(() => {
      void this.authenticate(token).then((current) => {
        if (current === null) socket.close(WS_CLOSE_UNAUTHORIZED, 'Sessão encerrada.');
      });
    }, SESSION_RECHECK_MS);
    recheck.unref();

    this.clients.set(socket, {
      stop: () => {
        unsubscribe();
        clearInterval(recheck);
      },
    });
    // Só ids: nunca o cookie nem dados da sessão.
    this.logger.log({ event: 'agent.telemetry.connected', userId: user.id, clients: this.clients.size });
  }

  handleDisconnect(socket: WebSocket): void {
    const client = this.clients.get(socket);
    if (client === undefined) return;
    client.stop();
    this.clients.delete(socket);
  }

  onModuleDestroy(): void {
    for (const client of this.clients.values()) client.stop();
    this.clients.clear();
  }

  private isOriginAllowed(request: IncomingMessage): boolean {
    const origin = request.headers.origin;
    // Sem `Origin` não é navegador (o cookie de sessão ainda é exigido).
    if (origin === undefined || origin === '') return true;
    if (this.allowedOrigins.includes(origin)) return true;
    try {
      return new URL(origin).host === request.headers.host;
    } catch {
      return false;
    }
  }

  private async authenticate(token: string) {
    try {
      return await this.authenticator.authenticate(token);
    } catch (error) {
      this.logger.warn(`Falha ao conferir a sessão do WebSocket: erro=${error instanceof Error ? error.name : 'desconhecido'}`);
      return null;
    }
  }
}
