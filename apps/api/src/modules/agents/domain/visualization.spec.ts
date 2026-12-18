import { reasoningOf, visualizationStateOf } from './visualization.js';

describe('visualização (spec 0018)', () => {
  describe('reasoningOf', () => {
    it('usa o thought do passo quando há', () => {
      expect(reasoningOf({ thought: 'Vou buscar.', decision: 'tool_calls', toolCalls: [] })).toBe('Vou buscar.');
    });

    it('sem thought, resume a decisão', () => {
      expect(reasoningOf({ thought: null, decision: 'final_answer', toolCalls: [] })).toBe('Respondeu ao objetivo.');
      expect(
        reasoningOf({
          thought: '  ',
          decision: 'tool_calls',
          toolCalls: [
            { id: '1', toolId: 'a', input: '{}' },
            { id: '2', toolId: 'a', input: '{}' },
            { id: '3', toolId: 'b', input: '{}' },
          ],
        }),
      ).toBe('Chamou a, b.');
      expect(reasoningOf({ thought: null, decision: 'error', toolCalls: [] })).toBe('Passo interrompido sem decisão.');
    });
  });

  describe('visualizationStateOf', () => {
    const live = { runId: 'r', reasoning: null };

    it('run vivo vence tudo', () => {
      expect(visualizationStateOf({ status: 'inactive' }, { status: 'failed' }, live)).toBe('running');
    });

    it('inativo, ocioso ou o status do último run', () => {
      expect(visualizationStateOf({ status: 'inactive' }, { status: 'completed' }, null)).toBe('inactive');
      expect(visualizationStateOf({ status: 'active' }, null, null)).toBe('idle');
      expect(visualizationStateOf({ status: 'active' }, { status: 'awaiting_approval' }, null)).toBe('awaiting_approval');
      expect(visualizationStateOf({ status: 'active' }, { status: 'failed' }, null)).toBe('failed');
    });
  });
});
