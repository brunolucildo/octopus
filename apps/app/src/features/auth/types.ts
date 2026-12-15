import { z } from "zod";

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const USER_NAME_MAX_LENGTH = 120;

export const authUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().nullable(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export type LoginPayload = { email: string; password: string };
export type RegisterPayload = LoginPayload & { name?: string };
