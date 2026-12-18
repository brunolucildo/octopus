import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ALLOWED_ORIGINS } from '../../../shared/cors-origins.js';
import { SESSION_AUTHENTICATOR, type SessionAuthenticator } from '../../application/ports/session-authenticator.js';
import { AuthenticateApiKeyUseCase } from '../../application/use-cases/authenticate-api-key.use-case.js';
import { SESSION_COOKIE_NAME } from '../../domain/auth-config.js';
import type { AuthenticatedRequest } from './authenticated-request.js';
import { readCookie } from './cookies.js';
import { isOriginAllowed } from './origin-check.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';

export const UNAUTHENTICATED_MESSAGE = 'Autenticação necessária.';
export const INVALID_API_KEY_MESSAGE = 'Chave de API inválida.';
const MCP_PATH_PREFIX = '/mcp';

function isMcpRoute(path: string): boolean {
  return path === MCP_PATH_PREFIX || path.startsWith(`${MCP_PATH_PREFIX}/`);
}

function readBearerToken(header: string | undefined): string | null {
  if (header === undefined) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1]?.trim() ?? '';
  return token === '' ? null : token;
}

/** Guard global (R4): toda rota exige sessão válida, exceto as marcadas com `@Public()`.
 *  Exceção de auth do MCP (spec 0017): `/mcp` exige API key Bearer da conta, nunca sessão cookie. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(SESSION_AUTHENTICATOR) private readonly authenticator: SessionAuthenticator,
    private readonly apiKeys: AuthenticateApiKeyUseCase,
    @Inject(ALLOWED_ORIGINS) private readonly allowedOrigins: readonly string[],
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (!isOriginAllowed(request.method, request.headers.origin, request.headers.host, this.allowedOrigins)) {
      throw new ForbiddenException('Origem não permitida.');
    }

    if (isMcpRoute(request.path)) {
      return this.authenticateMcpRequest(request);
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

  private async authenticateMcpRequest(request: AuthenticatedRequest): Promise<boolean> {
    const secret = readBearerToken(request.headers.authorization);
    if (secret === null) throw new UnauthorizedException(INVALID_API_KEY_MESSAGE);

    const result = await this.apiKeys.execute(secret);
    if (result === null) throw new UnauthorizedException(INVALID_API_KEY_MESSAGE);

    request.authUser = result.user;
    return true;
  }
}