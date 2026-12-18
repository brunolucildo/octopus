import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { ChatRouterNotConfiguredError, ChatRouterUnavailableError } from '../domain/errors.js';
import type { AgentRouter, RouteOption } from '../application/ports/agent-router.js';

export const TYPESAFE_SYSTEM_ONE_URL = 'https://api.typesafe.ai/v1/systemone';
export const JEV_MODEL = 'jev-latest';
/** Uma chamada por mensagem, sem retry (spec 0019, premissa): falhou ou passou disto, o chat responde 502. */
export const JEV_TIMEOUT_MS = 5_000;
const QUESTION_ID = 'agent';

const choiceResponseSchema = z.object({
  answers: z.object({
    [QUESTION_ID]: z.object({
      choice: z.string().optional(),
      probabilities: z.record(z.string(), z.number()).optional(),
    }),
  }),
});

type Fetch = typeof fetch;

/**
 * Roteador do chat pelo Jev, o modelo System One da TypeSafe (spec 0019, ADR 0020): **uma** pergunta `Choice`
 * com uma opção por agente elegível. Acesso por `fetch`, sem SDK, como Pinecone e OpenAI (ADR 0008). O estado é
 * só a mensagem atual; as opções são nome → descrição. A chave fica no servidor e nunca vai a log nem a erro.
 * Montado por fábrica no módulo (o construtor recebe ambiente e `fetch` só para os testes).
 */
export class TypesafeJevRouter implements AgentRouter {
  private readonly logger = new Logger(TypesafeJevRouter.name);

  constructor(
    private readonly env: Record<string, string | undefined> = process.env,
    private readonly fetchImpl: Fetch = (...args) => fetch(...args),
  ) {}

  isConfigured(): boolean {
    return this.apiKey() !== null;
  }

  async choose(message: string, options: readonly RouteOption[]): Promise<string> {
    const apiKey = this.apiKey();
    if (apiKey === null) throw new ChatRouterNotConfiguredError();
    const criteria = Object.fromEntries(
      options.map((option) => [option.name, option.description?.trim() || option.name]),
    );
    const startedAt = performance.now();

    let chosen: string | null = null;
    try {
      const response = await this.fetchImpl(TYPESAFE_SYSTEM_ONE_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: message,
          model: JEV_MODEL,
          questions: {
            [QUESTION_ID]: {
              type: 'choice',
              instructions: 'Qual agente deve responder a esta mensagem do usuário',
              criteria,
            },
          },
        }),
        signal: AbortSignal.timeout(JEV_TIMEOUT_MS),
      });
      if (response.ok) {
        const parsed = choiceResponseSchema.safeParse(await response.json());
        if (parsed.success) chosen = pickHighest(parsed.data.answers[QUESTION_ID], Object.keys(criteria));
      }
      this.log(chosen !== null ? 'chosen' : `rejected_${response.status}`, startedAt, options.length);
    } catch (error) {
      // Rede, timeout ou JSON inválido: só o nome do erro vai ao log (nunca a chave nem o corpo).
      this.log(error instanceof Error ? error.name : 'unknown_error', startedAt, options.length);
    }

    if (chosen === null) throw new ChatRouterUnavailableError();
    return chosen;
  }

  private apiKey(): string | null {
    const key = this.env.TYPESAFE_API_KEY?.trim();
    return key ? key : null;
  }

  private log(outcome: string, startedAt: number, options: number): void {
    this.logger.log({
      event: 'chat.route.jev',
      outcome,
      options,
      durationMs: Math.round(performance.now() - startedAt),
    });
  }
}

/**
 * A opção executada é a de maior probabilidade, sem limiar de confiança (R9); empate fica com o `choice` do Jev.
 * Sem probabilidades, vale o `choice` se for uma das opções enviadas.
 */
export function pickHighest(
  answer: { choice?: string | undefined; probabilities?: Record<string, number> | undefined },
  names: readonly string[],
): string | null {
  const probabilities = answer.probabilities ?? {};
  const scored = names.filter((name) => typeof probabilities[name] === 'number');
  if (scored.length > 0) {
    return scored.reduce((best, name) => {
      const score = probabilities[name] ?? 0;
      const bestScore = probabilities[best] ?? 0;
      return score > bestScore || (score === bestScore && name === answer.choice) ? name : best;
    });
  }
  return answer.choice !== undefined && names.includes(answer.choice) ? answer.choice : null;
}
