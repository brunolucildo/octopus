import { InvalidLoopTransitionError } from './errors.js';
import { RunTrace, type TransitionEvent } from './run-trace.js';
import { STEP_TEXT_MAX_LENGTH } from './run.js';

function path(trace: RunTrace): string[] {
  return trace.steps.flatMap((step) => step.transitions.map((t) => `${t.from}>${t.to}`));
}

describe('RunTrace', () => {
  it('registra a iteração com resposta final: idle → perceiving → reasoning → completed', () => {
    const trace = new RunTrace('Qual a capital da França?');

    trace.startIteration();
    trace.moveTo('reasoning');
    const outcome = trace.complete('Paris');

    expect(outcome).toEqual({ status: 'completed', output: 'Paris', stopReason: 'goal_achieved' });
    expect(trace.state).toBe('completed');
    expect(trace.iterations).toBe(1);
    expect(trace.steps[0]).toMatchObject({ iteration: 1, decision: 'final_answer', thought: null });
    expect(path(trace)).toEqual(['idle>perceiving', 'perceiving>reasoning', 'reasoning>completed']);
  });

  it('a origem da decisão é provider por padrão e cache quando registrada, por passo', () => {
    const trace = new RunTrace('g');

    trace.startIteration();
    trace.moveTo('reasoning');
    expect(trace.steps[0]?.decisionSource).toBe('provider');
    trace.recordDecisionSource('cache');
    trace.recordToolCalls(null, [{ id: 'c1', toolId: 'note', input: {} }]);
    trace.moveTo('acting');
    trace.moveTo('observing');
    trace.startIteration();
    trace.moveTo('reasoning');
    trace.recordDecisionSource('provider');
    trace.complete('ok');

    expect(trace.steps.map((step) => step.decisionSource)).toEqual(['cache', 'provider']);
  });

  it('passo interrompido antes da decisão fica com a origem provider', () => {
    const trace = new RunTrace('g');
    trace.startIteration();
    trace.moveTo('reasoning');
    trace.fail('timeout', 'estourou');
    expect(trace.steps[0]).toMatchObject({ decision: 'error', decisionSource: 'provider' });
  });

  it('o objetivo é fixo', () => {
    const trace = new RunTrace('objetivo');
    trace.startIteration();
    expect(trace.goal).toBe('objetivo');
  });

  it('com tool: reasoning → acting → observing e a próxima iteração começa em perceiving', () => {
    const trace = new RunTrace('g');

    trace.startIteration();
    trace.moveTo('reasoning');
    trace.recordToolCalls('Vou consultar.', [{ id: 'c1', toolId: 'get_temperature', input: { latitude: 1, longitude: 2 } }]);
    trace.moveTo('acting');
    trace.moveTo('observing');
    trace.recordObservation({ toolCallId: 'c1', toolId: 'get_temperature', ok: true, content: '{"temperature":20}' });
    trace.startIteration();

    expect(trace.iterations).toBe(2);
    expect(trace.steps[0]).toMatchObject({
      decision: 'tool_calls',
      thought: 'Vou consultar.',
      toolCalls: [{ id: 'c1', toolId: 'get_temperature', input: '{"latitude":1,"longitude":2}' }],
      observations: [{ toolCallId: 'c1', toolId: 'get_temperature', ok: true, content: '{"temperature":20}' }],
    });
    expect(trace.steps[1].transitions.map((t) => `${t.from}>${t.to}`)).toEqual(['observing>perceiving']);
  });

  it('recusa transição inválida sem mudar o estado', () => {
    const trace = new RunTrace('g');
    trace.startIteration();

    expect(() => trace.moveTo('observing')).toThrow(InvalidLoopTransitionError);
    expect(trace.state).toBe('perceiving');
    expect(() => trace.complete('cedo demais')).toThrow(InvalidLoopTransitionError);
    expect(trace.outcome).toBeNull();
    expect(trace.state).toBe('perceiving');
  });

  it('fail leva qualquer estado ativo a failed e guarda o motivo; chamadas seguintes não alteram o desfecho', () => {
    const trace = new RunTrace('g');
    trace.startIteration();
    trace.moveTo('reasoning');

    const first = trace.fail('timeout', 'A execução excedeu o tempo limite de 60 s.');
    const second = trace.fail('error', 'outro erro');

    expect(first).toEqual({ status: 'failed', error: 'A execução excedeu o tempo limite de 60 s.', stopReason: 'timeout' });
    expect(second).toBe(first);
    expect(trace.state).toBe('failed');
    expect(trace.steps[0].decision).toBe('error');
    expect(path(trace).at(-1)).toBe('reasoning>failed');
    expect(() => trace.moveTo('perceiving')).toThrow(InvalidLoopTransitionError);
  });

  it('depois de completed não aceita nova iteração nem fail', () => {
    const trace = new RunTrace('g');
    trace.startIteration();
    trace.moveTo('reasoning');
    const done = trace.complete('ok');

    expect(trace.fail('error', 'x')).toBe(done);
    expect(() => trace.startIteration()).toThrow(InvalidLoopTransitionError);
    expect(trace.iterations).toBe(1);
  });

  it('interrupção antes da primeira iteração ainda registra a transição', () => {
    const trace = new RunTrace('g');

    trace.fail('timeout', 'tempo');

    expect(trace.iterations).toBe(1);
    expect(path(trace)).toEqual(['idle>failed']);
  });

  it('remove segredos e corta o texto gravado em STEP_TEXT_MAX_LENGTH', () => {
    const trace = new RunTrace('g');
    trace.startIteration();
    trace.moveTo('reasoning');
    trace.recordToolCalls('usando sk-abcdefgh12345678', [{ id: 'c', toolId: 't', input: { token: 'Bearer abc.def-ghi' } }]);
    trace.moveTo('acting');
    trace.moveTo('observing');
    trace.recordObservation({ toolCallId: 'c', toolId: 't', ok: true, content: 'x'.repeat(STEP_TEXT_MAX_LENGTH + 50) });

    const step = trace.steps[0];
    expect(step.thought).toBe('usando sk-***');
    expect(step.toolCalls[0].input).not.toContain('abc.def-ghi');
    expect(step.observations[0].content).toHaveLength(STEP_TEXT_MAX_LENGTH);
    expect(step.observations[0].content.endsWith('…')).toBe(true);
  });

  it('mede a duração de cada passo com o relógio injetado', () => {
    let clock = 1_000;
    const trace = new RunTrace('g', { now: () => clock });
    trace.startIteration();
    clock = 1_250;
    trace.moveTo('reasoning');
    trace.recordToolCalls(null, []);
    trace.moveTo('acting');
    trace.moveTo('observing');
    clock = 1_400;
    trace.startIteration();
    clock = 1_450;
    trace.moveTo('reasoning');
    trace.complete('fim');

    expect(trace.steps.map((step) => step.durationMs)).toEqual([400, 50]);
  });

  it('notifica cada transição com iteração e, nas terminais, o motivo de parada', () => {
    const events: TransitionEvent[] = [];
    const trace = new RunTrace('g', { onTransition: (event) => events.push(event) });

    trace.startIteration();
    trace.moveTo('reasoning');
    trace.complete('ok');

    expect(events.map((e) => [e.from, e.to, e.iteration, e.stopReason])).toEqual([
      ['idle', 'perceiving', 1, null],
      ['perceiving', 'reasoning', 1, null],
      ['reasoning', 'completed', 1, 'goal_achieved'],
    ]);
  });
});

describe('RunTrace com aprovação (spec 0013)', () => {
  function pausedTrace(options: { now?: () => number } = {}) {
    const trace = new RunTrace('g', options);
    trace.startIteration();
    trace.moveTo('reasoning');
    trace.recordToolCalls(null, [
      { id: 'c1', toolId: 'get_temperature', input: { latitude: 1, longitude: 2 } },
      { id: 'c2', toolId: 'note', input: { key: 'k', content: 'v' } },
    ]);
    trace.awaitApproval();
    return trace;
  }

  it('aguardar aprovação grava a proposta pendente e move para awaiting_approval', () => {
    const trace = pausedTrace();

    expect(trace.state).toBe('awaiting_approval');
    expect(trace.isTerminal).toBe(false);
    expect(trace.steps[0]?.approval).toMatchObject({ status: 'pending', decidedAt: null, reason: null });
    expect(path(trace)).toEqual(['idle>perceiving', 'perceiving>reasoning', 'reasoning>awaiting_approval']);
  });

  it('aprovar volta ao fluxo normal: awaiting_approval → acting → observing', () => {
    const trace = pausedTrace();

    trace.approve();
    trace.moveTo('observing');

    expect(trace.steps[0]?.approval).toMatchObject({ status: 'approved' });
    expect(trace.steps[0]?.approval?.decidedAt).toBeInstanceOf(Date);
    expect(path(trace).slice(-3)).toEqual(['reasoning>awaiting_approval', 'awaiting_approval>acting', 'acting>observing']);
  });

  it('rejeitar leva a failed/rejected e guarda o motivo redigido no passo', () => {
    const trace = pausedTrace();

    const outcome = trace.deny('rejected', ' Não rode isto sk-proj-abcdefgh1234 ');

    expect(outcome).toEqual({
      status: 'failed',
      stopReason: 'rejected',
      error: 'Run rejeitado pelo operador: Não rode isto sk-***',
    });
    expect(trace.state).toBe('failed');
    expect(trace.steps[0]?.approval).toMatchObject({ status: 'rejected', reason: 'Não rode isto sk-***' });
    expect(path(trace).at(-1)).toBe('awaiting_approval>failed');
  });

  it('expirar e interromper registram o status no passo, sem motivo, e o desfecho próprio', () => {
    const expired = pausedTrace();
    expect(expired.deny('expired')).toMatchObject({ stopReason: 'approval_expired' });
    expect(expired.steps[0]?.approval).toMatchObject({ status: 'expired', reason: null });

    const interrupted = pausedTrace();
    expect(interrupted.deny('interrupted')).toMatchObject({ stopReason: 'interrupted' });
    expect(interrupted.steps[0]?.approval).toMatchObject({ status: 'interrupted', reason: null });
  });

  it('não aprova nem nega duas vezes: a segunda decisão é recusada ou ignorada', () => {
    const trace = pausedTrace();
    trace.approve();
    expect(() => trace.approve()).toThrow(InvalidLoopTransitionError);

    const denied = pausedTrace();
    const first = denied.deny('rejected');
    expect(denied.deny('expired')).toBe(first);
    expect(denied.steps[0]?.approval?.status).toBe('rejected');
  });

  it('só se pode aguardar aprovação logo depois de raciocinar', () => {
    const trace = new RunTrace('g');
    trace.startIteration();
    expect(() => trace.awaitApproval()).toThrow(InvalidLoopTransitionError);
    expect(trace.steps[0]?.approval).toBeNull();
  });

  it('a espera pela aprovação não entra na duração do passo', () => {
    let now = 0;
    const trace = new RunTrace('g', { now: () => now });
    trace.startIteration();
    trace.moveTo('reasoning');
    now = 1_000;
    trace.recordToolCalls(null, [{ id: 'c1', toolId: 'note', input: {} }]);
    trace.awaitApproval();
    now = 1_000 + 3_600_000; // 1 h esperando
    trace.approve();
    now += 500;
    trace.moveTo('observing');
    trace.startIteration();

    expect(trace.steps[0]?.durationMs).toBe(1_500);
  });

  it('negar também desconta a espera da duração do passo', () => {
    let now = 0;
    const trace = new RunTrace('g', { now: () => now });
    trace.startIteration();
    trace.moveTo('reasoning');
    now = 200;
    trace.recordToolCalls(null, [{ id: 'c1', toolId: 'note', input: {} }]);
    trace.awaitApproval();
    now = 200 + 86_400_000;
    trace.deny('expired');

    expect(trace.steps[0]?.durationMs).toBe(200);
  });

  it('reordena as observações do passo pela ordem dos pedidos do modelo', () => {
    const trace = pausedTrace();
    trace.recordObservation({ toolCallId: 'c2', toolId: 'note', ok: false, content: 'recusada' });
    trace.approve();
    trace.recordObservation({ toolCallId: 'c1', toolId: 'get_temperature', ok: true, content: '{}' });

    trace.orderObservations(['c1', 'c2']);

    expect(trace.steps[0]?.observations.map((o) => o.toolCallId)).toEqual(['c1', 'c2']);
  });

  it('o log de transição inclui awaiting_approval', () => {
    const events: TransitionEvent[] = [];
    const trace = new RunTrace('g', { onTransition: (event) => events.push(event) });
    trace.startIteration();
    trace.moveTo('reasoning');
    trace.awaitApproval();
    trace.deny('rejected');

    expect(events.map((e) => `${e.from}>${e.to}`)).toContain('reasoning>awaiting_approval');
    expect(events.at(-1)).toMatchObject({ from: 'awaiting_approval', to: 'failed', stopReason: 'rejected' });
  });
});
