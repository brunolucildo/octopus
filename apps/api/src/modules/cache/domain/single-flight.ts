export type FlightResult<T> = { value: T; shared: boolean };

/**
 * Duas chamadas simultâneas com a mesma chave compartilham uma só execução. Se a dona falha (erro ou abort),
 * a outra tenta uma vez por conta própria; nada do erro é guardado. Chaves diferentes não se bloqueiam.
 */
export class SingleFlight<T> {
  private readonly inflight = new Map<string, Promise<T>>();

  async run(key: string, task: () => Promise<T>): Promise<FlightResult<T>> {
    const existing = this.inflight.get(key);
    if (existing) {
      try {
        return { value: await existing, shared: true };
      } catch {
        // A dona falhou: esta chamada tem o próprio sinal e tenta sozinha.
        return { value: await task(), shared: false };
      }
    }

    const promise = task();
    this.inflight.set(key, promise);
    try {
      return { value: await promise, shared: false };
    } finally {
      if (this.inflight.get(key) === promise) this.inflight.delete(key);
    }
  }
}
