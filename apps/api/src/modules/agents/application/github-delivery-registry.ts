import { Inject, Injectable } from '@nestjs/common';
import { RUN_CLOCK } from './run-limiter.js';

export const DELIVERY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 10_000;

/**
 * Entregas e objetos do GitHub já aceitos (spec 0015, R18), em memória por 24 h: o GitHub reenvia a mesma entrega
 * e repete eventos do mesmo objeto, e cada repetição não pode gastar tokens de novo. Reiniciar a API zera o
 * registro, o que no pior caso repete um run (risco aceito na spec).
 */
@Injectable()
export class GithubDeliveryRegistry {
  private readonly seen = new Map<string, number>();

  constructor(@Inject(RUN_CLOCK) private readonly now: () => number) {}

  /** `true` quando a entrega e o objeto são novos (e passam a contar); `false` quando já foram aceitos. */
  claim(deliveryId: string | null, objectKey: string): boolean {
    this.prune();
    const keys = this.keysOf(deliveryId, objectKey);
    if (keys.some((key) => this.seen.has(key))) return false;
    const expiresAt = this.now() + DELIVERY_TTL_MS;
    for (const key of keys) this.seen.set(key, expiresAt);
    return true;
  }

  /** Devolve a marca: o run falhou ou não coube, então uma nova entrega pode tentar de novo. */
  release(deliveryId: string | null, objectKey: string): void {
    for (const key of this.keysOf(deliveryId, objectKey)) this.seen.delete(key);
  }

  private keysOf(deliveryId: string | null, objectKey: string): string[] {
    return deliveryId === null || deliveryId === '' ? [`object:${objectKey}`] : [`delivery:${deliveryId}`, `object:${objectKey}`];
  }

  private prune(): void {
    const now = this.now();
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt <= now) this.seen.delete(key);
    }
    while (this.seen.size >= MAX_ENTRIES) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
    }
  }
}
