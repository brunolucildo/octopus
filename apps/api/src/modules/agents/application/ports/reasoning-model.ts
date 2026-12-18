import type { Agent } from '../../domain/agent.js';
import type { DecisionSource, ToolCallRequest } from '../../domain/run.js';
import type { AgentTool } from './agent-tool.js';

/** Mensagem do contexto que o loop entrega ao modelo a cada iteração (fase Perceber). */
export type LoopMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; text: string | null; toolCalls: readonly ToolCallRequest[] }
  | { role: 'tool'; results: readonly { toolCallId: string; toolId: string; content: string }[] };

export type ReasoningRequest = {
  agent: Pick<Agent, 'id' | 'name' | 'instructions' | 'model' | 'temperature'>;
  /** Objetivo, pedidos anteriores do modelo e as observações das tools, em ordem. */
  messages: readonly LoopMessage[];
  /** Tools que este agente pode usar neste run (já filtradas pela política de acesso). */
  tools: readonly AgentTool[];
  /** Quando presente, o modelo é obrigado a pedir esta tool nesta iteração (não pode responder direto). */
  forcedToolId?: string;
  /** Teto de tokens de saída da chamada (spec 0014, R13). */
  maxOutputTokens: number;
  /** Aborta a chamada ao provedor quando o tempo limite estoura. */
  signal: AbortSignal;
};

/** Tokens que o provedor reportou; `null` no campo que ele não informou (vale a estimativa do loop). */
export type ReportedUsage = { inputTokens: number | null; outputTokens: number | null };

/**
 * Decisão do modelo numa iteração: responder ou pedir tools. `source` ausente equivale a `provider`; só o
 * decorator de cache preenche, com `cache` quando este run não chamou o provedor.
 */
export type ReasoningDecision =
  | { type: 'final_answer'; text: string; source?: DecisionSource; usage?: ReportedUsage }
  | {
      type: 'tool_calls';
      thought: string | null;
      toolCalls: readonly ToolCallRequest[];
      source?: DecisionSource;
      usage?: ReportedUsage;
    };

/**
 * Fase Raciocinar: **uma** chamada ao modelo. Quem executa as tools e decide continuar ou parar é o loop,
 * nunca o adaptador do provedor.
 */
export interface ReasoningModel {
  reason(request: ReasoningRequest): Promise<ReasoningDecision>;
}

export const REASONING_MODEL = Symbol('REASONING_MODEL');
/** Modelo real (provedor), sem cache: o decorator `CachedReasoningModel` o envolve e responde por `REASONING_MODEL`. */
export const REASONING_MODEL_ORIGIN = Symbol('REASONING_MODEL_ORIGIN');

/**
 * Modelo que, além de decidir, entrega cada trecho de texto à medida que o gera (spec 0019). Só os runs do chat
 * o usam, no lugar do `REASONING_MODEL`; o contrato da decisão é o mesmo (ADR 0020).
 */
export interface StreamingReasoningModel {
  reason(request: ReasoningRequest, onTextPart?: (text: string) => void): Promise<ReasoningDecision>;
}

export const STREAMING_REASONING_MODEL = Symbol('STREAMING_REASONING_MODEL');
