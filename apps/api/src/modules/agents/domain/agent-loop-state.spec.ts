import { canTransition, isTerminalState, transition } from './agent-loop-state.js';
import { InvalidLoopTransitionError } from './errors.js';
import { LOOP_STATES, type LoopState } from './run.js';

const VALID: Array<[LoopState, LoopState]> = [
  ['idle', 'perceiving'],
  ['perceiving', 'reasoning'],
  ['reasoning', 'completed'],
  ['reasoning', 'acting'],
  ['reasoning', 'failed'],
  ['acting', 'observing'],
  ['observing', 'perceiving'],
  ['observing', 'failed'],
  ['idle', 'failed'],
  ['perceiving', 'failed'],
  ['acting', 'failed'],
  ['reasoning', 'awaiting_approval'],
  ['awaiting_approval', 'acting'],
  ['awaiting_approval', 'failed'],
];

describe('máquina de estados do loop', () => {
  it.each(VALID)('aceita %s → %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
    expect(transition(from, to)).toBe(to);
  });

  it('recusa toda transição fora da tabela', () => {
    const valid = new Set(VALID.map(([from, to]) => `${from}>${to}`));
    for (const from of LOOP_STATES) {
      for (const to of LOOP_STATES) {
        if (valid.has(`${from}>${to}`)) continue;
        expect(canTransition(from, to), `${from} → ${to}`).toBe(false);
        expect(() => transition(from, to), `${from} → ${to}`).toThrow(InvalidLoopTransitionError);
      }
    }
  });

  it.each([
    ['awaiting_approval', 'completed'] as const,
    ['awaiting_approval', 'perceiving'] as const,
    ['awaiting_approval', 'observing'] as const,
    ['perceiving', 'awaiting_approval'] as const,
    ['acting', 'awaiting_approval'] as const,
  ])('recusa %s → %s (aprovação só entre raciocinar e agir)', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    expect(() => transition(from, to)).toThrow(InvalidLoopTransitionError);
  });

  it.each([['reasoning', 'observing'] as const, ['completed', 'perceiving'] as const, ['failed', 'perceiving'] as const])(
    'recusa %s → %s com mensagem clara',
    (from, to) => {
      expect(() => transition(from, to)).toThrow(`Transição inválida do loop: ${from} → ${to}.`);
    },
  );

  it('completed e failed são terminais; os demais não', () => {
    expect(LOOP_STATES.filter(isTerminalState)).toEqual(['completed', 'failed']);
  });
});
