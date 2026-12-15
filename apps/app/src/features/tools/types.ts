import { z } from "zod";

export const toolSchema = z.object({
  id: z.string(),
  description: z.string(),
  /** Tool com efeito fora do modelo (ex.: executa comando no servidor): a tela avisa ao liberá-la. */
  sensitive: z.boolean().default(false),
});

export type Tool = z.infer<typeof toolSchema>;
