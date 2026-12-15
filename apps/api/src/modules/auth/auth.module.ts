import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ALLOWED_ORIGINS, parseCorsOrigins } from '../shared/cors-origins.js';
import { RateLimitedFilter } from '../shared/rate-limited.exception.js';
import {
  AUTH_CLOCK,
  AUTH_CONFIG,
  AUTH_LIMITERS,
  type AuthClock,
  type AuthLimiters,
} from './application/auth-runtime.js';
import { PASSWORD_HASHER } from './application/ports/password-hasher.js';
import { SESSION_AUTHENTICATOR } from './application/ports/session-authenticator.js';
import { SESSION_TOKENS } from './application/ports/session-tokens.js';
import { SESSIONS_REPOSITORY } from './application/ports/sessions.repository.js';
import { USERS_REPOSITORY } from './application/ports/users.repository.js';
import { AuthenticateSessionUseCase } from './application/use-cases/authenticate-session.use-case.js';
import { LoginUseCase } from './application/use-cases/login.use-case.js';
import { LogoutUseCase } from './application/use-cases/logout.use-case.js';
import { RegisterUserUseCase } from './application/use-cases/register-user.use-case.js';
import { AttemptLimiter } from './domain/attempt-limiter.js';
import {
  LOGIN_IP_MAX_FAILURES,
  LOGIN_PAIR_MAX_FAILURES,
  LOGIN_WINDOW_MS,
  REGISTER_IP_MAX_ATTEMPTS,
  REGISTER_WINDOW_MS,
  loadAuthConfig,
} from './domain/auth-config.js';
import { CryptoSessionTokens } from './infrastructure/crypto-session-tokens.js';
import { DrizzleSessionsRepository } from './infrastructure/drizzle-sessions.repository.js';
import { DrizzleUsersRepository } from './infrastructure/drizzle-users.repository.js';
import { ScryptPasswordHasher } from './infrastructure/scrypt-password-hasher.js';
import { AuthController } from './interface/http/auth.controller.js';
import { AuthGuard } from './interface/http/auth.guard.js';

@Module({
  controllers: [AuthController],
  providers: [
    // Configuração inválida impede a API de subir (nomeia a variável).
    { provide: AUTH_CONFIG, useFactory: () => loadAuthConfig(process.env) },
    { provide: AUTH_CLOCK, useValue: (() => Date.now()) as AuthClock },
    {
      provide: AUTH_LIMITERS,
      useFactory: (clock: AuthClock): AuthLimiters => ({
        loginPair: new AttemptLimiter(LOGIN_PAIR_MAX_FAILURES, LOGIN_WINDOW_MS, clock),
        loginIp: new AttemptLimiter(LOGIN_IP_MAX_FAILURES, LOGIN_WINDOW_MS, clock),
        registerIp: new AttemptLimiter(REGISTER_IP_MAX_ATTEMPTS, REGISTER_WINDOW_MS, clock),
      }),
      inject: [AUTH_CLOCK],
    },
    { provide: ALLOWED_ORIGINS, useFactory: () => parseCorsOrigins(process.env) },
    { provide: USERS_REPOSITORY, useClass: DrizzleUsersRepository },
    { provide: SESSIONS_REPOSITORY, useClass: DrizzleSessionsRepository },
    { provide: PASSWORD_HASHER, useFactory: () => new ScryptPasswordHasher() },
    { provide: SESSION_TOKENS, useClass: CryptoSessionTokens },
    RegisterUserUseCase,
    LoginUseCase,
    LogoutUseCase,
    AuthenticateSessionUseCase,
    { provide: SESSION_AUTHENTICATOR, useExisting: AuthenticateSessionUseCase },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: RateLimitedFilter },
  ],
  exports: [SESSION_AUTHENTICATOR],
})
export class AuthModule {}
