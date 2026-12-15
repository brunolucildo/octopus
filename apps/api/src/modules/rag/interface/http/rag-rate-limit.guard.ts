import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { AttemptLimiter } from '../../../auth/domain/attempt-limiter.js';
import type { AuthenticatedRequest } from '../../../auth/interface/http/authenticated-request.js';
import { RateLimitedException } from '../../../shared/rate-limited.exception.js';

/** Endpoints do RAG que chamam embeddings: no máximo 30 por minuto por usuário (spec 0014, R19). */
export const RAG_REQUESTS_PER_MINUTE = 30;
const MINUTE_MS = 60_000;

@Injectable()
export class RagRateLimitGuard implements CanActivate {
  private readonly limiter = new AttemptLimiter(RAG_REQUESTS_PER_MINUTE, MINUTE_MS, () => Date.now());

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const key = request.authUser?.id ?? request.ip ?? 'desconhecido';
    const wait = this.limiter.retryAfterSeconds(key);
    if (wait > 0) throw new RateLimitedException('Muitas requisições ao RAG. Tente novamente em instantes.', wait);
    this.limiter.record(key);
    return true;
  }
}
