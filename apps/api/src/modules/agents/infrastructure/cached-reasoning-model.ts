import { z } from 'zod';
import { containsSecret } from '../domain/run-failure.js';
import type { TwoLayerCache } from '../../cache/application/ports/two-layer-cache.js';
import type {
  ReasoningDecision,
  ReasoningModel,
  ReasoningRequest,
} from '../application/ports/reasoning-model.js';

const storedDecisionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('final_answer'), text: z.string() }),
  z.object({
    type: z.literal('tool_calls'),
    thought: z.string().nullable(),
    toolCalls: z.array(z.object({ id: z.string(), toolId: z.string(), input: z.unknown() })),
  }),
]);

/** Só a decisão do modelo é guardada: o formato lido é conferido; qualquer divergência conta como miss. */
function readStoredDecision(stored: unknown): ReasoningDecision | null {
  const parsed = storedDecisionSchema.safeParse(stored);
  if (!parsed.success) return null;
  const decision = parsed.data;
  if (decision.type === 'final_answer') return { type: 'final_answer', text: decision.text };
  return {
    type: 'tool_calls',
    thought: decision.thought,
    toolCalls: decision.toolCalls.map((call) => ({ id: call.id, toolId: call.toolId, input: call.input })),
  };
}

function decisionHasSecret(decision: ReasoningDecision): boolean {
  if (decision.type === 'final_answer') return containsSecret(decision.text);
  return containsSecret(`${decision.thought ?? ''} ${JSON.stringify(decision.toolCalls)}`);
}

/** Tudo o que muda a resposta do modelo. Tools entram pelo contrato (id, descrição, schema de entrada). */
function buildCacheInput(request: ReasoningRequest): unknown {
  const { agent, messages, tools, forcedToolId } = request;
  return {
    agentId: agent.id,
    model: agent.model,
    temperature: agent.temperature,
    instructions: agent.instructions,
    messages,
    tools: [...tools]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((tool) => ({
        id: tool.id,
        description: tool.description,
        inputSchema: z.toJSONSchema(tool.inputSchema),
      })),
    forcedToolId: forcedToolId ?? null,
  };
}

/**
 * Decorator do `ReasoningModel` (spec 0012): a mesma entrada não volta a chamar o LLM. A decisão vem do cache
 * (`source: 'cache'`) ou do provedor; o cache nunca falha nem atrasa o run, e erro do provedor não é guardado.
 */
export class CachedReasoningModel implements ReasoningModel {
  constructor(
    private readonly origin: ReasoningModel,
    private readonly cache: TwoLayerCache,
  ) {}

  async reason(request: ReasoningRequest): Promise<ReasoningDecision> {
    let input: unknown;
    try {
      input = buildCacheInput(request);
    } catch {
      // Schema de tool que não vira JSON Schema: sem chave confiável, segue direto ao provedor.
      return this.origin.reason(request);
    }

    const result = await this.cache.getOrCompute<ReasoningDecision>({
      namespace: 'llm',
      input,
      ownerAgentId: request.agent.id,
      signal: request.signal,
      validate: readStoredDecision,
      // Resposta com segredo é entregue (e redigida pelo loop), mas nunca fica em L1 nem em L2 (spec 0014, R30).
      shouldStore: (decision) => !decisionHasSecret(decision),
      compute: () => this.origin.reason(request),
    });
    return result.source === 'origin' ? result.value : { ...result.value, source: 'cache' };
  }
}
