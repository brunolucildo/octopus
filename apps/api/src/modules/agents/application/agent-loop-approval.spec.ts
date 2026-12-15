import { z } from 'zod';
import { scriptedModel } from '../../../../test/support/fake-reasoning-model.js';
import type { Agent } from '../domain/agent.js';
import { RunTrace } from '../domain/run-trace.js';
import { MAX_TOOL_CALLS_PER_ITERATION, STEP_TEXT_MAX_LENGTH, type ToolCallRequest } from '../domain/run.js';
import { AgentLoop } from './agent-loop.js';
import type { AgentTool } from './ports/agent-tool.js';
import type { ApprovalDecision, ApprovalGate, ApprovalProposal } from './ports/approval-gate.js';
import type { ReasoningDecision } from './ports/reasoning-model.js';
import { testGuardrails, testLimits } from '../../../../test/support/agents-fixtures.js';

const agent: Pick<Agent, 'id' | 'name' | 'instructions' | 'model' | 'temperature' | 'executionMode' | 'guardrails'> = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Clima',
  instructions: 'Responda sobre o clima.',
  model: 'gpt-4.1-mini',
  temperature: 0.5,
  executionMode: 'loop',
  guardrails: { judge: false, pii: 'flag' },
};

const RUN_ID = '00000000-0000-4000-8000-0000000000aa';
const call = (id: string, toolId: string, input: unknown): ToolCallRequest => ({ id, toolId, input });
const asksFor = (...toolCalls: ToolCallRequest[]): ReasoningDecision => ({ type: 'tool_calls', thought: null, toolCalls });
const answers = (text: string): ReasoningDecision => ({ type: 'final_answer', text });
const SAO_PAULO = { latitude: -23.5505, longitude: -46.6333 };

function temperatureTool() {
  const execute = vi.fn(async () => ({ temperature: 21 }));
  const tool: AgentTool = {
    id: 'get_temperature',
    description: 'Temperatura atual',
    inputSchema: z.strictObject({ latitude: z.number(), longitude: z.number() }),
    execute,
  };
  return { tool, execute };
}

function noteTool() {
  const execute = vi.fn(async () => ({ saved: true }));
  const tool: AgentTool = {
    id: 'note',
    description: 'Anota',
    // O schema remove campos extras: o que executa é diferente do que o modelo mandou.
    inputSchema: z.object({ key: z.string(), content: z.string().max(5_000) }),
    execute,
  };
  return { tool, execute };
}

/** Portão controlado pelo teste: guarda as propostas e só decide quando o teste manda. */
function manualGate() {
  const proposals: ApprovalProposal[] = [];
  const resolvers: Array<(decision: ApprovalDecision) => void> = [];
  const gate: ApprovalGate = {
    request: (proposal) => {
      proposals.push(proposal);
      return new Promise((resolve) => resolvers.push(resolve));
    },
  };
  const decide = (decision: ApprovalDecision, index = proposals.length - 1) => resolvers[index]?.(decision);
  return { gate, proposals, decide };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(steps: Parameters<typeof scriptedModel>[0], tools: AgentTool[]) {
  const model = scriptedModel(steps);
  const loop = new AgentLoop(model, testGuardrails(), testLimits());
  const trace = new RunTrace('Quanto faz em São Paulo?');
  const { gate, proposals, decide } = manualGate();
  const signal = new AbortController().signal;
  const done = loop.run({ agent, trace, runId: RUN_ID, memories: [], tools, signal, approvalGate: gate });
  return { model, trace, done, proposals, decide };
}

describe('AgentLoop com aprovação (spec 0013)', () => {
  it('pede aprovação antes de executar e não executa nada enquanto espera', async () => {
    const { tool, execute } = temperatureTool();
    const { trace, proposals } = setup([asksFor(call('c1', 'get_temperature', SAO_PAULO)), answers('21 °C.')], [tool]);

    await tick();

    expect(proposals).toEqual([{ iteration: 1, toolCalls: [{ id: 'c1', toolId: 'get_temperature' }] }]);
    expect(execute).not.toHaveBeenCalled();
    expect(trace.state).toBe('awaiting_approval');
    expect(trace.steps[0]?.approval).toMatchObject({ status: 'pending' });
    expect(trace.steps[0]?.toolCalls).toEqual([{ id: 'c1', toolId: 'get_temperature', input: JSON.stringify(SAO_PAULO) }]);
    expect(trace.steps[0]?.observations).toEqual([]);
  });

  it('aprovado: executa a tool, observa e segue até a resposta final', async () => {
    const { tool, execute } = temperatureTool();
    const { trace, done, decide, model } = setup([asksFor(call('c1', 'get_temperature', SAO_PAULO)), answers('21 °C.')], [tool]);
    await tick();

    decide({ type: 'approved' });
    await done;

    expect(execute).toHaveBeenCalledTimes(1);
    expect(trace.outcome).toEqual({ status: 'completed', output: '21 °C.', stopReason: 'goal_achieved' });
    expect(trace.steps[0]?.approval).toMatchObject({ status: 'approved' });
    expect(trace.steps[0]?.observations).toMatchObject([{ toolCallId: 'c1', ok: true }]);
    expect(model.requests[1]?.messages.at(-1)).toMatchObject({ role: 'tool', results: [{ toolCallId: 'c1' }] });
    expect(trace.steps[0]?.transitions.map((t) => `${t.from}>${t.to}`)).toEqual([
      'idle>perceiving',
      'perceiving>reasoning',
      'reasoning>awaiting_approval',
      'awaiting_approval>acting',
      'acting>observing',
    ]);
  });

  it('rejeitado: nada executa, run falha com rejected e o motivo vai para o passo', async () => {
    const { tool, execute } = temperatureTool();
    const { trace, done, decide } = setup([asksFor(call('c1', 'get_temperature', SAO_PAULO))], [tool]);
    await tick();

    decide({ type: 'denied', denial: 'rejected', reason: 'Não quero' });
    await done;

    expect(execute).not.toHaveBeenCalled();
    expect(trace.outcome).toMatchObject({ status: 'failed', stopReason: 'rejected' });
    expect(trace.steps[0]?.approval).toMatchObject({ status: 'rejected', reason: 'Não quero' });
    expect(trace.steps[0]?.observations).toEqual([]);
  });

  it.each([
    ['expired', 'approval_expired'],
    ['interrupted', 'interrupted'],
  ] as const)('negado por %s: run falha com %s', async (denial, stopReason) => {
    const { tool, execute } = temperatureTool();
    const { trace, done, decide } = setup([asksFor(call('c1', 'get_temperature', SAO_PAULO))], [tool]);
    await tick();

    decide({ type: 'denied', denial, reason: null });
    await done;

    expect(execute).not.toHaveBeenCalled();
    expect(trace.outcome).toMatchObject({ status: 'failed', stopReason });
  });

  it('a tool recebe exatamente o que o operador viu: a entrada validada, sem campos extras do modelo', async () => {
    const { tool, execute } = noteTool();
    const { trace, done, decide } = setup(
      [asksFor(call('c1', 'note', { key: 'k', content: 'v', extra: 'lixo' })), answers('ok')],
      [tool],
    );
    await tick();

    expect(trace.steps[0]?.toolCalls[0]?.input).toBe('{"key":"k","content":"v"}');
    decide({ type: 'approved' });
    await done;

    expect(execute).toHaveBeenCalledWith({ key: 'k', content: 'v' }, expect.anything());
  });

  it('chamada recusada por regra não pausa: vira observação ok:false e o run segue sem aprovação', async () => {
    const { tool, execute } = temperatureTool();
    const { trace, done, proposals } = setup(
      [asksFor(call('c1', 'inexistente', {}), call('c2', 'get_temperature', { latitude: 'x' })), answers('Não deu.')],
      [tool],
    );

    await done;

    expect(proposals).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
    expect(trace.outcome?.status).toBe('completed');
    expect(trace.steps[0]?.approval).toBeNull();
    expect(trace.steps[0]?.observations.map((o) => [o.toolCallId, o.ok])).toEqual([
      ['c1', false],
      ['c2', false],
    ]);
  });

  it('lote misto: pausa só pelas executáveis; recusas já ficam gravadas e a ordem final segue o pedido', async () => {
    const { tool, execute } = temperatureTool();
    const { trace, done, proposals, decide, model } = setup(
      [
        asksFor(call('c1', 'get_temperature', SAO_PAULO), call('c2', 'inexistente', {}), call('c3', 'get_temperature', SAO_PAULO)),
        answers('feito'),
      ],
      [tool],
    );
    await tick();

    expect(proposals[0]?.toolCalls.map((c) => c.id)).toEqual(['c1', 'c3']);
    expect(trace.steps[0]?.observations.map((o) => o.toolCallId)).toEqual(['c2']);
    expect(execute).not.toHaveBeenCalled();

    decide({ type: 'approved' });
    await done;

    expect(execute).toHaveBeenCalledTimes(2);
    expect(trace.steps[0]?.observations.map((o) => [o.toolCallId, o.ok])).toEqual([
      ['c1', true],
      ['c2', false],
      ['c3', true],
    ]);
    const toolMessage = model.requests[1]?.messages.at(-1);
    expect(toolMessage).toMatchObject({ role: 'tool' });
    expect(toolMessage?.role === 'tool' ? toolMessage.results.map((r) => r.toolCallId) : []).toEqual(['c1', 'c2', 'c3']);
  });

  it('mais de 5 chamadas: as excedentes são recusadas e só as 5 primeiras entram na proposta', async () => {
    const { tool } = temperatureTool();
    const calls = Array.from({ length: MAX_TOOL_CALLS_PER_ITERATION + 1 }, (_, i) => call(`c${i}`, 'get_temperature', SAO_PAULO));
    const { trace, proposals, decide, done } = setup([asksFor(...calls), answers('ok')], [tool]);
    await tick();

    expect(proposals[0]?.toolCalls).toHaveLength(MAX_TOOL_CALLS_PER_ITERATION);
    expect(trace.steps[0]?.observations).toMatchObject([{ toolCallId: `c${MAX_TOOL_CALLS_PER_ITERATION}`, ok: false }]);
    decide({ type: 'approved' });
    await done;
  });

  it('entrada maior que o limite de revisão é recusada por regra, sem pausar', async () => {
    const { tool, execute } = noteTool();
    const huge = 'a'.repeat(STEP_TEXT_MAX_LENGTH);
    const { trace, done, proposals } = setup([asksFor(call('c1', 'note', { key: 'k', content: huge })), answers('ok')], [tool]);

    await done;

    expect(proposals).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
    expect(trace.steps[0]?.observations[0]).toMatchObject({ ok: false });
    expect(trace.steps[0]?.observations[0]?.content).toContain('não pode ser revisada');
  });

  it('cada iteração com tool pede uma nova aprovação', async () => {
    const { tool, execute } = temperatureTool();
    const { trace, done, proposals, decide } = setup(
      [asksFor(call('c1', 'get_temperature', SAO_PAULO)), asksFor(call('c2', 'get_temperature', SAO_PAULO)), answers('fim')],
      [tool],
    );
    await tick();
    decide({ type: 'approved' }, 0);
    await tick();

    expect(proposals).toHaveLength(2);
    expect(proposals[1]?.iteration).toBe(2);
    expect(execute).toHaveBeenCalledTimes(1);

    decide({ type: 'approved' }, 1);
    await done;

    expect(execute).toHaveBeenCalledTimes(2);
    expect(trace.steps.map((s) => s.approval?.status ?? null)).toEqual(['approved', 'approved', null]);
  });

  it('resposta final direta não pede aprovação', async () => {
    const { trace, done, proposals } = setup([answers('Paris')], []);

    await done;

    expect(proposals).toEqual([]);
    expect(trace.outcome?.status).toBe('completed');
    expect(trace.steps[0]?.approval).toBeNull();
  });
});
