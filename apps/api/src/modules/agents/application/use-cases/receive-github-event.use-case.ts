import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  GithubWebhookBusyError,
  GithubWebhookNotConfiguredError,
  GithubWebhookPayloadError,
  GithubWebhookSignatureError,
} from '../../domain/errors.js';
import { decideWebhook, isValidSignature, MAX_AGENTS_PER_EVENT, WEBHOOK_MAX_BODY_BYTES } from '../../domain/github/webhook.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import { GithubDeliveryRegistry } from '../github-delivery-registry.js';
import { RunLimiter } from '../run-limiter.js';
import { RunExecutor } from '../run-executor.js';

export const GITHUB_WEBHOOK_CONFIG = Symbol('GITHUB_WEBHOOK_CONFIG');

export type GithubWebhookConfig = {
  /** `GITHUB_WEBHOOK_SECRET`; `null` desliga o receptor (503). */
  secret: string | null;
  /** `GITHUB_REPOSITORY` validado (`owner/name`); `null` desliga o receptor (503). */
  repository: string | null;
};

export type ReceiveGithubEventInput = {
  rawBody: Buffer | undefined;
  signature: string | undefined;
  event: string | undefined;
  deliveryId: string | undefined;
};

export type ReceiveGithubEventResult =
  | { status: 200; body: { pong: true } | { duplicate: true } }
  | { status: 202; body: { ignored: string } | { runs: number } };

export function loadGithubWebhookConfig(
  env: Readonly<Record<string, string | undefined>>,
  parseRepository: (raw: string | undefined) => string | null,
): GithubWebhookConfig {
  const secret = env.GITHUB_WEBHOOK_SECRET?.trim();
  return { secret: secret ? secret : null, repository: parseRepository(env.GITHUB_REPOSITORY) };
}

/**
 * Recebe o webhook do GitHub (spec 0015, B): confere a assinatura, filtra o evento, aplica a idempotência e o teto
 * de concorrência e inicia, em segundo plano, um run por agente ativo com o trigger `github` correspondente.
 */
@Injectable()
export class ReceiveGithubEventUseCase {
  private readonly logger = new Logger(ReceiveGithubEventUseCase.name);

  constructor(
    @Inject(GITHUB_WEBHOOK_CONFIG) private readonly config: GithubWebhookConfig,
    @Inject(AGENTS_REPOSITORY) private readonly agentsRepository: AgentsRepository,
    private readonly executor: RunExecutor,
    private readonly limiter: RunLimiter,
    private readonly deliveries: GithubDeliveryRegistry,
  ) {}

  async execute({ rawBody, signature, event, deliveryId }: ReceiveGithubEventInput): Promise<ReceiveGithubEventResult> {
    const { secret, repository } = this.config;
    if (secret === null || repository === null) throw new GithubWebhookNotConfiguredError();
    if (rawBody === undefined) throw new GithubWebhookPayloadError(false);
    if (rawBody.length > WEBHOOK_MAX_BODY_BYTES) throw new GithubWebhookPayloadError(true);
    if (!isValidSignature(rawBody, signature, secret)) throw new GithubWebhookSignatureError();

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new GithubWebhookPayloadError(false);
    }

    const decision = decideWebhook({ event, payload, repository });
    const action = typeof payload === 'object' && payload !== null && 'action' in payload ? String(payload.action) : null;
    const log = (outcome: string, extra: { number?: number | null; runs?: number } = {}) =>
      this.logger.log({
        event: 'github.webhook.received',
        githubEvent: event ?? null,
        action,
        deliveryId: deliveryId ?? null,
        number: extra.number ?? null,
        decision: outcome,
        runs: extra.runs ?? 0,
      });

    if (decision.kind === 'ping') {
      log('ping');
      return { status: 200, body: { pong: true } };
    }
    if (decision.kind === 'invalid') {
      log('invalido');
      throw new GithubWebhookPayloadError(false);
    }
    if (decision.kind === 'ignored') {
      log(`ignorado:${decision.reason}`, { number: decision.number });
      return { status: 202, body: { ignored: decision.reason } };
    }

    const matching = (await this.agentsRepository.findAll()).filter(
      (agent) => agent.status === 'active' && agent.trigger?.type === 'github' && agent.trigger.config.event === decision.event,
    );
    if (matching.length === 0) {
      log('ignorado:sem-agente', { number: decision.number });
      return { status: 202, body: { ignored: 'sem-agente' } };
    }
    const agents = matching.slice(0, MAX_AGENTS_PER_EVENT);
    if (matching.length > agents.length) {
      this.logger.warn({ event: 'github.webhook.agents_capped', matching: matching.length, started: agents.length });
    }

    const id = deliveryId ?? null;
    if (!this.deliveries.claim(id, decision.objectKey)) {
      log('duplicado', { number: decision.number });
      return { status: 200, body: { duplicate: true } };
    }

    // Tudo ou nada: sem vaga para todos, nenhum começa e a entrega não fica registrada (R29).
    if (this.limiter.githubCapacity() < agents.length) {
      this.deliveries.release(id, decision.objectKey);
      log('ocupado', { number: decision.number });
      throw new GithubWebhookBusyError();
    }

    // As vagas são tomadas de forma síncrona dentro de `start`, no mesmo turno desta verificação.
    const runs = agents.map((agent) =>
      this.executor.startInBackground(agent, decision.input, { origin: 'github', triggeredByRunId: null }, decision.depth),
    );
    void Promise.allSettled(runs).then((results) => {
      const failed = results.every((result) => result.status === 'rejected' || result.value.status === 'failed');
      if (failed) this.deliveries.release(id, decision.objectKey);
    });

    log('disparado', { number: decision.number, runs: runs.length });
    return { status: 202, body: { runs: runs.length } };
  }
}
