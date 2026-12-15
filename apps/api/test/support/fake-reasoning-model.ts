import type { Agent } from '../../src/modules/agents/domain/agent.js';
import type { AgentTool } from '../../src/modules/agents/application/ports/agent-tool.js';
import type {
  ReasoningDecision,
  ReasoningModel,
  ReasoningRequest,
} from '../../src/modules/agents/application/ports/reasoning-model.js';

/** Visão simplificada de uma chamada ao modelo: quem pergunta, o objetivo e as tools liberadas. */
export type FakeRun = {
  agent: Pick<Agent, 'id' | 'name' | 'instructions' | 'model' | 'temperature'>;
  input: string;
  tools: readonly AgentTool[];
  signal: AbortSignal;
};

function goalOf(request: ReasoningRequest): string {
  const first = request.messages[0];
  return first?.role === 'user' ? first.content : '';
}

/** Modelo simulado que sempre responde com texto final, sem rede nem OpenAI. */
export function finalAnswerModel(reply: (request: FakeRun) => Promise<string>): ReasoningModel {
  return {
    reason: async (request) => ({
      type: 'final_answer',
      text: await reply({ agent: request.agent, input: goalOf(request), tools: request.tools, signal: request.signal }),
    }),
  };
}

type Step = ReasoningDecision | ((request: ReasoningRequest) => Promise<ReasoningDecision>);

/**
 * Modelo simulado com roteiro: cada chamada consome um passo (o último se repete).
 * `requests` guarda o que o loop entregou ao modelo em cada iteração.
 */
export function scriptedModel(steps: readonly Step[]): ReasoningModel & { requests: ReasoningRequest[] } {
  const requests: ReasoningRequest[] = [];
  return {
    requests,
    reason: async (request) => {
      requests.push(request);
      const step = steps[Math.min(requests.length - 1, steps.length - 1)];
      return typeof step === 'function' ? step(request) : step;
    },
  };
}
