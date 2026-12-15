import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ALLOWED_ORIGINS } from '../../../shared/cors-origins.js';
import { SESSION_AUTHENTICATOR, type SessionAuthenticator } from '../../application/ports/session-authenticator.js';
import { SESSION_COOKIE_NAME } from '../../domain/auth-config.js';
import type { AuthenticatedRequest } from './authenticated-request.js';
import { readCookie } from './cookies.js';
import { isOriginAllowed } from './origin-check.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';

export const UNAUTHENTICATED_MESSAGE = 'Autenticação necessária.';

/** Guard global (R4): toda rota exige sessão válida, exceto as marcadas com `@Public()`. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(SESSION_AUTHENTICATOR) private readonly authenticator: SessionAuthenticator,
    @Inject(ALLOWED_ORIGINS) private readonly allowedOrigins: readonly string[],
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (!isOriginAllowed(request.method, request.headers.origin, request.headers.host, this.allowedOrigins)) {
      throw new ForbiddenException('Origem não permitida.');
    }

    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic === true) return true;

    const token = readCookie(request.headers.cookie, SESSION_COOKIE_NAME);
    const user = await this.authenticator.authenticate(token);
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED_MESSAGE);
    request.authUser = user;
    return true;
  }
}
