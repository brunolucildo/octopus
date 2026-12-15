import { z } from 'zod';
import { scriptedModel } from '../../../../test/support/fake-reasoning-model.js';
import { testGuardrails, testLimits } from '../../../../test/support/agents-fixtures.js';
import type { Agent } from '../domain/agent.js';
import { RunTrace } from '../domain/run-trace.js';
import { STEP_TEXT_MAX_LENGTH, type ToolCallRequest } from '../domain/run.js';
import { AgentLoop } from './agent-loop.js';
import type { AgentTool, AgentToolContext } from './ports/agent-tool.js';
import type { LoopMessage, ReasoningDecision } from './ports/reasoning-model.js';

const agent: Pick<Agent, 'id' | 'name' | 'instructions' | 'model' | 'temperature' | 'executionMode' | 'guardrails'> = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Revisor',
  instructions: 'Revise PRs.',
  model: 'gpt-4.1-mini',
  temperature: 0.2,
  executionMode: 'loop',
  guardrails: { judge: false, pii: 'flag' },
};

const call = (id: string, toolId: string): ToolCallRequest => ({ id, toolId, input: {} });
const asksFor = (...toolCalls: ToolCallRequest[]): ReasoningDecision => ({ type: 'tool_calls', thought: null, toolCalls });
const answers = (text: string): ReasoningDecision => ({ type: 'final_answer', text });

function bigTool(id: string, size: number, maxResultChars?: number): AgentTool {
  return {
    id,
    description: id,
    inputSchema: z.strictObject({}),
    ...(maxResultChars !== undefined ? { maxResultChars } : {}),
    execute: async () => ({ text: 'x'.repeat(size) }),
  };
}

async function runWith(tools: AgentTool[], steps: Parameters<typeof scriptedModel>[0], depth?: number) {
  const model = scriptedModel(steps);
  const loop = new AgentLoop(model, testGuardrails(), testLimits());
  const trace = new RunTrace('Revise o PR 1.');
  await loop.run({
    agent,
    trace,
    runId: '00000000-0000-4000-8000-0000000000aa',
    memories: [],
    tools,
    signal: new AbortController().signal,
    ...(depth !== undefined ? { depth } : {}),
  });
  return { model, trace };
}

function toolMessageText(messages: readonly LoopMessage[]): string {
  const tool = messages.find((message) => message.role === 'tool');
  if (tool?.role !== 'tool') throw new Error('mensagem de tool ausente');
  return tool.results.map((result) => result.content).join('');
}

describe('AgentLoop: tamanho do resultado das tools (spec 0015, R8)', () => {
  it('tool com maxResultChars entrega o resultado grande ao modelo e grava só 2 000 caracteres no passo', async () => {
    const { model, trace } = await runWith([bigTool('big', 9_000, 12_000)], [asksFor(call('c1', 'big')), answers('ok')]);

    expect(toolMessageText(model.requests[1]?.messages ?? [])).toContain('x'.repeat(8_900));
    expect(trace.steps[0]?.observations[0]?.content.length).toBeLessThanOrEqual(STEP_TEXT_MAX_LENGTH);
  });

  it('o limite da tool corta o que passa dele', async () => {
    const { model } = await runWith([bigTool('big', 30_000, 12_000)], [asksFor(call('c1', 'big')), answers('ok')]);

    const text = toolMessageText(model.requests[1]?.messages ?? []);
    expect(text).toContain('x'.repeat(10_000));
    expect(text).not.toContain('x'.repeat(13_000));
  });

  it('tool sem maxResultChars continua cortada em 2 000 caracteres (comportamento de sempre)', async () => {
    const { model } = await runWith([bigTool('plain', 9_000)], [asksFor(call('c1', 'plain')), answers('ok')]);

    const text = toolMessageText(model.requests[1]?.messages ?? []);
    expect(text).toContain('x'.repeat(1_900));
    expect(text).not.toContain('x'.repeat(2_100));
  });

  it('segredo no resultado grande continua redigido', async () => {
    const secret = 'sk-proj-abcdefghijklmnopqrstuvwx1234';
    const tool: AgentTool = {
      id: 'leaky',
      description: 'leaky',
      inputSchema: z.strictObject({}),
      maxResultChars: 12_000,
      execute: async () => ({ text: `${'y'.repeat(3_000)} ${secret}` }),
    };
    const { model } = await runWith([tool], [asksFor(call('c1', 'leaky')), answers('ok')]);

    expect(toolMessageText(model.requests[1]?.messages ?? [])).not.toContain(secret);
  });
});

describe('AgentLoop: contexto da tool (spec 0015, R19, R25)', () => {
  it('entrega o nome do agente e o nível do run à tool', async () => {
    let received: AgentToolContext | null = null;
    const spy: AgentTool = {
      id: 'spy',
      description: 'spy',
      inputSchema: z.strictObject({}),
      execute: async (_input, context) => {
        received = context;
        return 'ok';
      },
    };

    await runWith([spy], [asksFor(call('c1', 'spy')), answers('ok')], 2);

    expect(received).toMatchObject({ agentName: 'Revisor', depth: 2 });
  });
});
