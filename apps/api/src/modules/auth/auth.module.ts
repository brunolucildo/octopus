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
import { API_KEYS_REPOSITORY } from './application/ports/api-keys.repository.js';
import { API_KEY_TOKENS } from './application/ports/api-key-tokens.js';
import { AuthenticateApiKeyUseCase } from './application/use-cases/authenticate-api-key.use-case.js';
import { CreateApiKeyUseCase } from './application/use-cases/create-api-key.use-case.js';
import { ListApiKeysUseCase } from './application/use-cases/list-api-keys.use-case.js';
import { RevokeApiKeyUseCase } from './application/use-cases/revoke-api-key.use-case.js';
import { CryptoApiKeyTokens } from './infrastructure/crypto-api-key-tokens.js';
import { DrizzleApiKeysRepository } from './infrastructure/drizzle-api-keys.repository.js';
import { ApiKeysController } from './interface/http/api-keys.controller.js';

@Module({
  controllers: [AuthController, ApiKeysController],
  providers: [
    // Configuracao invalida impede a API de subir (nomeia a variavel).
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
    { provide: API_KEYS_REPOSITORY, useClass: DrizzleApiKeysRepository },
    { provide: PASSWORD_HASHER, useFactory: () => new ScryptPasswordHasher() },
    { provide: SESSION_TOKENS, useClass: CryptoSessionTokens },
    { provide: API_KEY_TOKENS, useClass: CryptoApiKeyTokens },
    RegisterUserUseCase,
    LoginUseCase,
    LogoutUseCase,
    AuthenticateSessionUseCase,
    CreateApiKeyUseCase,
    ListApiKeysUseCase,
    RevokeApiKeyUseCase,
    AuthenticateApiKeyUseCase,
    { provide: SESSION_AUTHENTICATOR, useExisting: AuthenticateSessionUseCase },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: RateLimitedFilter },
  ],
  // O WebSocket da visualização (spec 0018) autentica a conexão com a mesma sessão e confere a mesma lista de origens.
  exports: [SESSION_AUTHENTICATOR, ALLOWED_ORIGINS],
})
export class AuthModule {}