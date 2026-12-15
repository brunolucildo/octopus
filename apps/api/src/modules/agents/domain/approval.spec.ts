import { approvalFailure, interruptPendingRun, isApprovalExpired, normalizeApprovalReason } from './approval.js';
import { RUN_APPROVAL_TTL_MS, type Run } from './run.js';
import { serializeForReview, serializeForStep } from './step-text.js';
import { STEP_TEXT_MAX_LENGTH } from './run.js';
import { EMPTY_USAGE } from './run.js';

describe('approvalFailure', () => {
  it('rejeitado sem motivo', () => {
    expect(approvalFailure('rejected')).toEqual({ stopReason: 'rejected', error: 'Run rejeitado pelo operador.' });
  });

  it('rejeitado com motivo: redigido e anexado', () => {
    const { error, stopReason } = approvalFailure('rejected', '  Não rode isto sk-proj-abcdefgh1234  ');
    expect(stopReason).toBe('rejected');
    expect(error).toBe('Run rejeitado pelo operador: Não rode isto sk-***');
  });

  it('motivo só com espaços equivale a sem motivo', () => {
    expect(approvalFailure('rejected', '   ').error).toBe('Run rejeitado pelo operador.');
  });

  it('expirado e interrompido têm mensagem e motivo próprios, em pt-BR', () => {
    expect(approvalFailure('expired')).toEqual({
      stopReason: 'approval_expired',
      error: 'A aprovação expirou após 24 h sem resposta.',
    });
    expect(approvalFailure('interrupted')).toEqual({
      stopReason: 'interrupted',
      error: 'O servidor foi reiniciado enquanto o run aguardava aprovação. Execute o agente novamente.',
    });
  });
});

describe('normalizeApprovalReason', () => {
  it('apara, redige e trata vazio como ausente', () => {
    expect(normalizeApprovalReason(undefined)).toBeNull();
    expect(normalizeApprovalReason(null)).toBeNull();
    expect(normalizeApprovalReason('  ')).toBeNull();
    expect(normalizeApprovalReason('  motivo ')).toBe('motivo');
    expect(normalizeApprovalReason('Bearer abc.def.ghi')).toBe('Bearer ***');
  });
});

describe('isApprovalExpired (prazo de 24 h)', () => {
  const requestedAt = new Date('2026-12-14T12:00:00.000Z');

  it('um segundo antes das 24 h ainda vale; nas 24 h expira', () => {
    expect(isApprovalExpired(requestedAt, new Date(requestedAt.getTime() + RUN_APPROVAL_TTL_MS - 1_000))).toBe(false);
    expect(isApprovalExpired(requestedAt, new Date(requestedAt.getTime() + RUN_APPROVAL_TTL_MS))).toBe(true);
  });
});

describe('serializeForReview (limite de revisão)', () => {
  /** JSON `{"t":"…"}` com exatamente `length` caracteres. */
  const inputWithJsonLength = (length: number) => ({ t: 'a'.repeat(length - '{"t":""}'.length) });

  it('entrada de 2 000 caracteres é revisável e vai inteira, sem corte', () => {
    const input = inputWithJsonLength(STEP_TEXT_MAX_LENGTH);
    const { text, reviewable } = serializeForReview(input);
    expect(text).toBe(JSON.stringify(input));
    expect(text).toHaveLength(STEP_TEXT_MAX_LENGTH);
    expect(reviewable).toBe(true);
  });

  it('entrada de 2 001 caracteres não é revisável (o passo a gravaria cortada)', () => {
    const input = inputWithJsonLength(STEP_TEXT_MAX_LENGTH + 1);
    expect(serializeForReview(input).reviewable).toBe(false);
    expect(serializeForStep(input)).toHaveLength(STEP_TEXT_MAX_LENGTH);
  });

  it('o texto de revisão é redigido (segredo não aparece)', () => {
    const { text } = serializeForReview({ command: 'curl -H "Authorization: Bearer abcdefghijkl"' });
    expect(text).not.toContain('abcdefghijkl');
    expect(text).toContain('Bearer ***');
  });
});

describe('interruptPendingRun', () => {
  const at = new Date('2026-12-14T12:00:00.000Z');
  const now = new Date('2026-12-14T13:00:00.000Z');
  const pendingRun: Run = {
    id: 'r1',
    agentId: 'a1',
    origin: 'manual',
    triggeredByRunId: null,
    status: 'awaiting_approval',
    input: 'oi',
    output: null,
    error: null,
    durationMs: 10,
    model: 'm',
    temperature: 1,
    startedAt: at,
    goal: 'oi',
    iterations: 2,
    stopReason: null,
    requiresApproval: true,
    usageTotal: EMPTY_USAGE,
    guardrailEvents: [],
    startedByUserId: null,
    steps: [
      {
        iteration: 1,
        decision: 'tool_calls',
        decisionSource: 'provider',
        thought: null,
        toolCalls: [],
        observations: [],
        usage: EMPTY_USAGE,
        approval: { status: 'approved', requestedAt: at, decidedAt: at, reason: null, decidedByUserId: null },
        transitions: [],
        startedAt: at,
        durationMs: 1,
      },
      {
        iteration: 2,
        decision: 'tool_calls',
        decisionSource: 'provider',
        thought: null,
        toolCalls: [],
        observations: [],
        usage: EMPTY_USAGE,
        approval: { status: 'pending', requestedAt: at, decidedAt: null, reason: null, decidedByUserId: null },
        transitions: [{ from: 'reasoning', to: 'awaiting_approval', at }],
        startedAt: at,
        durationMs: 0,
      },
    ],
  };

  it('vira failed/interrupted e marca só o passo pendente', () => {
    const run = interruptPendingRun(pendingRun, now);

    expect(run).toMatchObject({
      status: 'failed',
      stopReason: 'interrupted',
      output: null,
      error: 'O servidor foi reiniciado enquanto o run aguardava aprovação. Execute o agente novamente.',
    });
    expect(run.steps[0]?.approval?.status).toBe('approved');
    expect(run.steps[1]?.approval).toMatchObject({ status: 'interrupted', decidedAt: now, reason: null });
    expect(run.steps[1]?.transitions.at(-1)).toEqual({ from: 'awaiting_approval', to: 'failed', at: now });
  });

  it('não muda o run original', () => {
    interruptPendingRun(pendingRun, now);
    expect(pendingRun.status).toBe('awaiting_approval');
    expect(pendingRun.steps[1]?.approval?.status).toBe('pending');
  });
});
