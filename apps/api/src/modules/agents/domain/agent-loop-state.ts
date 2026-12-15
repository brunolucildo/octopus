import { InvalidLoopTransitionError } from './errors.js';
import type { LoopState } from './run.js';

/**
 * Transições válidas do loop (spec 0008, §4.2 e spec 0013). Qualquer outra é recusada.
 * `completed` e `failed` são terminais; o tempo limite leva qualquer estado ativo a `failed`.
 * `awaiting_approval` só existe em agentes com aprovação: sai por aprovação (`acting`) ou por encerramento (`failed`).
 */
const TRANSITIONS: Readonly<Record<LoopState, readonly LoopState[]>> = {
  idle: ['perceiving', 'failed'],
  perceiving: ['reasoning', 'failed'],
  reasoning: ['acting', 'completed', 'failed', 'awaiting_approval'],
  awaiting_approval: ['acting', 'failed'],
  acting: ['observing', 'failed'],
  observing: ['perceiving', 'failed'],
  completed: [],
  failed: [],
};

export function isTerminalState(state: LoopState): boolean {
  return state === 'completed' || state === 'failed';
}

export function canTransition(from: LoopState, to: LoopState): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Devolve o novo estado ou lança `InvalidLoopTransitionError` (o estado de quem chama não muda). */
export function transition(from: LoopState, to: LoopState): LoopState {
  if (!canTransition(from, to)) throw new InvalidLoopTransitionError(from, to);
  return to;
}
