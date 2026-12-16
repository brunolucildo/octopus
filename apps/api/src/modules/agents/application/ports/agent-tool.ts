import type { z } from 'zod';
import type { RunNotes } from '../../domain/memory.js';

export type AgentToolContext = {
  /** Aborta a chamada quando o run estoura o tempo limite. */
  signal: AbortSignal;
  /** Agente dono do run: as tools de memória agem sempre sobre ele. */
  agentId: string;
  /** Nome do agente dono do run (rodapé de rastreio das tools do GitHub, spec 0015). */
  agentName: string;
  runId: string;
  /** Nível do run na cadeia: o manual é 0; o disparado por issue do GitHub herda o da issue (spec 0015, R19). */
  depth: number;
  /** Bloco de notas do run atual (memória soft); descartado quando o run termina. */
  notes: RunNotes;
};

/**
 * Ferramenta que o agente pode chamar durante um run. `id` é o nome que o modelo enxerga
 * (apenas letras, números, `_` e `-`); `description` diz ao modelo quando usá-la.
 */
export type AgentTool<TInput = unknown> = {
  id: string;
  description: string;
  /** Tool com efeito fora do modelo (ex.: executa comando no servidor); a tela avisa ao liberá-la. */
  sensitive?: boolean;
  /**
   * Tool prioritária: quando o agente a tem liberada (e o modo é `loop`), o modelo é obrigado a chamá-la na
   * **primeira** iteração, antes de qualquer resposta (spec 0011: `search_knowledge`). Depois segue livre.
   */
  callFirst?: boolean;
  /**
   * Tamanho máximo do resultado entregue ao modelo (spec 0015, R8). O padrão é `STEP_TEXT_MAX_LENGTH`; só a tool
   * que declara mais recebe mais. O texto gravado no passo continua cortado no padrão.
   */
  maxResultChars?: number;
  inputSchema: z.ZodType<TInput>;
  execute(input: TInput, context: AgentToolContext): Promise<unknown>;
};
