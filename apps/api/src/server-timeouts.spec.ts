import type { Server } from 'node:http';
import { HEADERS_TIMEOUT_MS, REQUEST_TIMEOUT_MARGIN_MS, applyServerTimeouts } from './server-timeouts.js';

const fakeServer = () => ({ requestTimeout: 0, headersTimeout: 0 }) as unknown as Server;

describe('applyServerTimeouts', () => {
  it('requestTimeout fica acima do tempo limite do run, com folga para juiz e gravação', () => {
    const server = fakeServer();
    applyServerTimeouts(server, {});
    expect(server.requestTimeout).toBe(60_000 + REQUEST_TIMEOUT_MARGIN_MS);
    expect(server.headersTimeout).toBe(HEADERS_TIMEOUT_MS);
  });

  it('acompanha RUN_TIMEOUT_MS configurado', () => {
    const server = fakeServer();
    applyServerTimeouts(server, { RUN_TIMEOUT_MS: '120000' });
    expect(server.requestTimeout).toBe(120_000 + REQUEST_TIMEOUT_MARGIN_MS);
  });
});
