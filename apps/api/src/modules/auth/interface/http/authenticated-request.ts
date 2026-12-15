import type { Request } from 'express';
import type { AuthUser } from '../../domain/user.js';

/** Requisição depois do guard: `authUser` é o dono da sessão. */
export type AuthenticatedRequest = Request & { authUser?: AuthUser };
