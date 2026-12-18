import type { INestApplication } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';

/**
 * O gateway de telemetria (spec 0018) usa `ws`, como `configureApp` liga em produção. Os e2e que montam a
 * aplicação sem `configureApp` chamam isto antes de `init()`; sem o adapter, o Nest procura o socket.io.
 */
export function useTestWebSockets(app: INestApplication): void {
  app.useWebSocketAdapter(new WsAdapter(app));
}
