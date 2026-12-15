import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { SESSION_AUTHENTICATOR, type SessionAuthenticator } from '../../application/ports/session-authenticator.js';
import { SESSION_COOKIE_NAME } from '../../domain/auth-config.js';
import { readCookie } from './cookies.js';
import { UNAUTHENTICATED_MESSAGE } from './auth.guard.js';

export const DOCS_PATHS = ['/docs', '/docs-json', '/docs-yaml'];

/**
 * O Swagger é montado fora do roteador do Nest, então o guard global não o alcança: este middleware põe
 * `/docs` e o JSON atrás da mesma sessão (R4). Registre antes de `SwaggerModule.setup`.
 */
export function protectDocs(app: INestApplication): void {
  const authenticator = app.get<SessionAuthenticator>(SESSION_AUTHENTICATOR);
  app.use(DOCS_PATHS, (request: Request, response: Response, next: NextFunction) => {
    authenticator
      .authenticate(readCookie(request.headers.cookie, SESSION_COOKIE_NAME))
      .then((user) => {
        if (user !== null) {
          next();
          return;
        }
        response.status(401).json({ statusCode: 401, message: UNAUTHENTICATED_MESSAGE, error: 'Unauthorized' });
      })
      .catch(next);
  });
}
