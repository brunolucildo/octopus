import { z } from 'zod';
import { agentIdParamSchema, updateAgentShape } from '../../../agents/interface/http/agent.schemas.js';

/**
 * Entrada de `update_agent` (spec 0016, R6): o `id` mais os mesmos campos do `PATCH /agents/:id`, que vêm do mesmo
 * formato (`updateAgentShape`), então uma regra alterada na API vale aqui sem outra mudança.
 */
export const updateAgentMcpSchema = z
  .strictObject({
    id: agentIdParamSchema.describe('Id (UUID) do agente a atualizar; obtenha-o em list_agents.'),
    ...updateAgentShape,
  })
  .refine((value) => Object.keys(value).some((key) => key !== 'id'), {
    message: 'Informe ao menos um campo para atualizar além do id.',
  });

export type UpdateAgentMcpInput = z.infer<typeof updateAgentMcpSchema>;
