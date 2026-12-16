import { z } from 'zod';
import { containsSecret } from '../../domain/run-failure.js';
import {
  AGENT_TEMPERATURE_STEP,
  EXECUTION_MODES,
  GITHUB_TRIGGER_EVENTS,
  PII_MODES,
  MAX_AGENT_TEMPERATURE,
  MIN_AGENT_TEMPERATURE,
} from '../../domain/agent.js';
import { APPROVAL_REASON_MAX_LENGTH, RUN_INPUT_MAX_LENGTH } from '../../domain/run.js';

const cronField =
  /^(\*(\/[0-9]{1,2})?|([0-9]{1,2}(-[0-9]{1,2})?)(\/[0-9]{1,2})?)(,(\*(\/[0-9]{1,2})?|([0-9]{1,2}(-[0-9]{1,2})?)(\/[0-9]{1,2})?))*$/;

function isValidCronSchedule(value: string): boolean {
  const parts = value.trim().split(/\s+/);
  if (parts.length !== 5) return false;

  const ranges: Array<[number, number]> = [
    [0, 59],
    [0, 23],
    [1, 31],
    [1, 12],
    [0, 6],
  ];

  return parts.every((part, index) => {
    if (!cronField.test(part)) return false;
    const [min, max] = ranges[index];
    const numbers = part.match(/\d+/g)?.map(Number) ?? [];
    return numbers.every((n) => n >= min && n <= max);
  });
}

const nameSchema = z
  .string({ error: 'Nome deve ser um texto.' })
  .trim()
  .min(1, 'Nome é obrigatório.')
  .max(120, 'Nome deve ter no máximo 120 caracteres.');

/** Tetos dos textos do agente (spec 0014, R12): evitam contexto gigante a cada run. */
export const AGENT_INSTRUCTIONS_MAX_LENGTH = 20_000;
export const AGENT_DESCRIPTION_MAX_LENGTH = 2_000;

const NO_SECRET_MESSAGE = 'não inclua chaves, tokens, senhas ou connection strings neste campo.';

const descriptionSchema = z
  .string({ error: 'Descrição deve ser um texto.' })
  .trim()
  .min(1, 'Descrição não pode ser vazia.')
  .max(AGENT_DESCRIPTION_MAX_LENGTH, `Descrição deve ter no máximo ${AGENT_DESCRIPTION_MAX_LENGTH} caracteres.`)
  .refine((value) => !containsSecret(value), `Descrição: ${NO_SECRET_MESSAGE}`);

const instructionsSchema = z
  .string({ error: 'Instruções devem ser um texto.' })
  .trim()
  .min(1, 'Instruções são obrigatórias.')
  .max(AGENT_INSTRUCTIONS_MAX_LENGTH, `Instruções devem ter no máximo ${AGENT_INSTRUCTIONS_MAX_LENGTH} caracteres.`)
  .refine((value) => !containsSecret(value), `Instruções: ${NO_SECRET_MESSAGE}`);

const modelSchema = z
  .string({ error: 'Modelo deve ser um texto.' })
  .trim()
  .min(1, 'Modelo é obrigatório.')
  .max(120, 'Modelo deve ter no máximo 120 caracteres.')
  .describe('Identificador do modelo de linguagem (padrão gpt-4.1-mini).');

/** Aceita só múltiplos de 0.1 (0.1, 0.2, ... 2.0), tolerando o erro de ponto flutuante. */
function isTemperatureStep(value: number): boolean {
  const steps = value / AGENT_TEMPERATURE_STEP;
  return Math.abs(steps - Math.round(steps)) < 1e-9;
}

const temperatureSchema = z
  .number({ error: 'Temperatura deve ser um número.' })
  .min(MIN_AGENT_TEMPERATURE, `Temperatura deve ser no mínimo ${MIN_AGENT_TEMPERATURE}.`)
  .max(MAX_AGENT_TEMPERATURE, `Temperatura deve ser no máximo ${MAX_AGENT_TEMPERATURE.toFixed(1)}.`)
  .refine(isTemperatureStep, 'Temperatura deve variar em passos de 0.1 (uma casa decimal).')
  .describe('Temperatura do modelo, de 0.1 a 2.0 em passos de 0.1 (padrão 1.0).');

const executionModeSchema = z.enum(EXECUTION_MODES, {
  error: 'Modo de execução deve ser "single_shot" ou "loop".',
}).describe('"loop" (padrão) permite tools em várias iterações; "single_shot" faz uma única chamada ao modelo, sem tools.');

const defaultPromptSchema = z
  .string({ error: 'Prompt padrão deve ser um texto.' })
  .trim()
  .min(1, 'Prompt padrão não pode ser vazio.')
  .max(RUN_INPUT_MAX_LENGTH, `Prompt padrão deve ter no máximo ${RUN_INPUT_MAX_LENGTH} caracteres.`)
  .refine((value) => !containsSecret(value), `Prompt padrão: ${NO_SECRET_MESSAGE}`)
  .describe('Prompt padrão do agente; obrigatório quando o trigger é cron.');

const allowedToolsSchema = z
  .array(
    z.string({ error: 'Tool deve ser um texto.' }).trim().min(1, 'Tool não pode ser vazia.').max(64, 'Id de tool muito longo.'),
    { error: 'Tools permitidas devem ser uma lista.' },
  )
  .max(50, 'Informe no máximo 50 tools.')
  .describe('Ids das tools do catálogo que o agente pode usar (vazio = nenhuma). Id desconhecido é recusado e a resposta lista os válidos.');

const guardrailsSchema = z.strictObject({
  judge: z.boolean({ error: 'Verificação por modelo-juiz deve ser verdadeiro ou falso.' }).optional(),
  pii: z.enum(PII_MODES, { error: 'Dados pessoais deve ser "off", "flag", "redact" ou "block".' }).optional(),
}).describe('Guardrails do agente: judge liga o modelo-juiz (consome tokens); pii trata dados pessoais na saída (off, flag, redact ou block).');

const requiresApprovalSchema = z
  .boolean({ error: 'Exigir aprovação deve ser verdadeiro ou falso.' })
  .describe('Com true, nenhuma tool executa sem o operador aprovar o que o modelo propôs (padrão false).');

const statusSchema = z.enum(['active', 'inactive'], {
  error: 'Status deve ser "active" ou "inactive".',
});

const webhookTriggerSchema = z.strictObject({
  type: z.literal('webhook'),
  config: z.strictObject({
    endpoint: z
      .string({ error: 'Endpoint do webhook deve ser um texto.' })
      .url('Endpoint do webhook deve ser uma URL válida.')
      .refine((value) => {
        try {
          const url = new URL(value);
          return url.protocol === 'http:' || url.protocol === 'https:';
        } catch {
          return false;
        }
      }, 'Endpoint do webhook deve usar http ou https.'),
  }),
});

const cronTriggerSchema = z.strictObject({
  type: z.literal('cron'),
  config: z.strictObject({
    schedule: z
      .string({ error: 'Schedule do cron deve ser um texto.' })
      .refine(isValidCronSchedule, 'Schedule do cron deve ter 5 campos válidos (minuto hora dia-do-mês mês dia-da-semana).'),
  }),
});

const agentTriggerSchema = z.strictObject({
  type: z.literal('agent'),
  config: z.strictObject({
    agentId: z.uuid('Agente de destino deve ser um UUID válido.'),
  }),
});

const githubTriggerSchema = z.strictObject({
  type: z.literal('github'),
  config: z.strictObject({
    event: z.enum(GITHUB_TRIGGER_EVENTS, { error: 'Evento do GitHub deve ser "issue_opened" ou "pull_request_opened".' }),
  }),
});

export const triggerSchema = z.discriminatedUnion('type', [
  webhookTriggerSchema,
  cronTriggerSchema,
  agentTriggerSchema,
  githubTriggerSchema,
]).describe(
  'Gatilho único do agente: webhook (config.endpoint), cron (config.schedule de 5 campos; exige defaultPrompt), agent (config.agentId de um agente ativo, sem ciclos) ou github (config.event). Em atualização, null remove o gatilho.',
);

export const createAgentSchema = z
  .strictObject({
    name: nameSchema,
    description: descriptionSchema.nullable().optional(),
    instructions: instructionsSchema,
    model: modelSchema.optional(),
    temperature: temperatureSchema.optional(),
    executionMode: executionModeSchema.optional(),
    defaultPrompt: defaultPromptSchema.nullable().optional(),
    allowedTools: allowedToolsSchema.optional(),
    requiresApproval: requiresApprovalSchema.optional(),
    guardrails: guardrailsSchema.optional(),
    trigger: triggerSchema.nullable().optional(),
    status: statusSchema.optional(),
  })
  .refine((value) => value.trigger?.type !== 'cron' || (value.defaultPrompt ?? null) !== null, {
    path: ['defaultPrompt'],
    message: 'Prompt padrão é obrigatório quando o trigger é cron.',
  });

/** Campos atualizáveis de um agente; a tool MCP `update_agent` (spec 0016) reaproveita o mesmo formato com o `id`. */
export const updateAgentShape = {
  name: nameSchema.optional(),
  description: descriptionSchema.nullable().optional(),
  instructions: instructionsSchema.optional(),
  model: modelSchema.optional(),
  temperature: temperatureSchema.optional(),
  executionMode: executionModeSchema.optional(),
  defaultPrompt: defaultPromptSchema.nullable().optional(),
  allowedTools: allowedToolsSchema.optional(),
  requiresApproval: requiresApprovalSchema.optional(),
  guardrails: guardrailsSchema.optional(),
  trigger: triggerSchema.nullable().optional(),
  status: statusSchema.optional(),
};

export const updateAgentSchema = z
  .strictObject(updateAgentShape)
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Informe ao menos um campo para atualizar.',
  });

/** `input` é obrigatório para agentes sem cron (conferido no caso de uso); agentes cron usam o prompt padrão. */
export const runAgentSchema = z.strictObject({
  input: z
    .string({ error: 'Entrada deve ser um texto.' })
    .trim()
    .min(1, 'Entrada é obrigatória.')
    .max(RUN_INPUT_MAX_LENGTH, `Entrada deve ter no máximo ${RUN_INPUT_MAX_LENGTH} caracteres.`)
    .optional(),
});

export const agentIdParamSchema = z.uuid('ID do agente deve ser um UUID válido.');
export const runIdParamSchema = z.uuid('ID do run deve ser um UUID válido.');
export const memoryIdParamSchema = z.uuid('ID da memória deve ser um UUID válido.');

export type CreateAgentBody = z.infer<typeof createAgentSchema>;
export type UpdateAgentBody = z.infer<typeof updateAgentSchema>;
export type RunAgentBody = z.infer<typeof runAgentSchema>;

/** Corpo da rejeição (spec 0013): o corpo inteiro e o motivo são opcionais; texto vazio vale como ausente. */
export const rejectRunSchema = z.strictObject({
  reason: z
    .string({ error: 'Motivo deve ser um texto.' })
    .trim()
    .max(APPROVAL_REASON_MAX_LENGTH, `Motivo deve ter no máximo ${APPROVAL_REASON_MAX_LENGTH} caracteres.`)
    .optional(),
}).default({});

export type RejectRunBody = z.infer<typeof rejectRunSchema>;
