import type { AttemptLimiter } from '../domain/attempt-limiter.js';

/** Relógio em ms (injetável nos testes). */
export const AUTH_CLOCK = Symbol('AUTH_CLOCK');
export type AuthClock = () => number;

export const AUTH_CONFIG = Symbol('AUTH_CONFIG');

export type AuthLimiters = {
  loginPair: AttemptLimiter;
  loginIp: AttemptLimiter;
  registerIp: AttemptLimiter;
};
export const AUTH_LIMITERS = Symbol('AUTH_LIMITERS');
