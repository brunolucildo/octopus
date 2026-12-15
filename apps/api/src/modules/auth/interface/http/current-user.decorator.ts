import { createParamDecorator, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { AuthUser } from '../../domain/user.js';
import type { AuthenticatedRequest } from './authenticated-request.js';

/** Usuário da sessão (anexado pelo guard). Em rota pública não existe. */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): AuthUser => {
  const user = context.switchToHttp().getRequest<AuthenticatedRequest>().authUser;
  if (user === undefined) throw new UnauthorizedException('Autenticação necessária.');
  return user;
});
