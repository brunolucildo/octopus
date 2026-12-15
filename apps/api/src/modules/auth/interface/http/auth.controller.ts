import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { RateLimitedException } from '../../../shared/rate-limited.exception.js';
import { AUTH_CONFIG } from '../../application/auth-runtime.js';
import { LoginUseCase } from '../../application/use-cases/login.use-case.js';
import { LogoutUseCase } from '../../application/use-cases/logout.use-case.js';
import { RegisterUserUseCase } from '../../application/use-cases/register-user.use-case.js';
import { SESSION_COOKIE_NAME, type AuthConfig } from '../../domain/auth-config.js';
import {
  EmailAlreadyRegisteredError,
  InvalidCredentialsError,
  SignupNotAllowedError,
  TooManyAttemptsError,
} from '../../domain/errors.js';
import type { AuthUser } from '../../domain/user.js';
import { loginSchema, registerSchema, type LoginBody, type RegisterBody } from './auth.schemas.js';
import { CurrentUser } from './current-user.decorator.js';
import { readCookie } from './cookies.js';
import { Public } from './public.decorator.js';

function clientIp(request: Request): string {
  return request.ip ?? request.socket.remoteAddress ?? 'desconhecido';
}

function mapError(error: unknown): Error {
  if (error instanceof TooManyAttemptsError) return new RateLimitedException(error.message, error.retryAfterSeconds);
  if (error instanceof InvalidCredentialsError) return new UnauthorizedException(error.message);
  if (error instanceof SignupNotAllowedError) return new ForbiddenException(error.message);
  if (error instanceof EmailAlreadyRegisteredError) return new ConflictException(error.message);
  return error instanceof Error ? error : new Error('Erro interno inesperado.');
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly registerUser: RegisterUserUseCase,
    private readonly loginUser: LoginUseCase,
    private readonly logoutUser: LogoutUseCase,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
  ) {}

  @Public()
  @Post('register')
  @ApiCreatedResponse({ description: 'Conta criada. Não abre sessão: entre em `POST /auth/login`.' })
  @ApiBadRequestResponse({ description: 'E-mail ou senha inválidos (senha de 10 a 128 caracteres).' })
  @ApiForbiddenResponse({ description: 'Cadastro não autorizado (e-mail fora de `AUTH_SIGNUP_ALLOWLIST`).' })
  @ApiConflictResponse({ description: 'Não foi possível criar a conta (e-mail já cadastrado).' })
  @ApiTooManyRequestsResponse({ description: 'Muitos cadastros deste IP; veja `Retry-After`.' })
  async register(
    @Body({ schema: registerSchema })
    body: RegisterBody,
    @Req() request: Request,
  ): Promise<AuthUser> {
    try {
      return await this.registerUser.execute({ email: body.email, password: body.password, name: body.name ?? null }, clientIp(request));
    } catch (error) {
      throw mapError(error);
    }
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Sessão aberta: a credencial vai num cookie `HttpOnly`.' })
  @ApiUnauthorizedResponse({ description: 'E-mail ou senha inválidos (mesma resposta para os dois casos).' })
  @ApiTooManyRequestsResponse({ description: 'Muitas tentativas; veja `Retry-After`.' })
  async login(
    @Body({ schema: loginSchema })
    body: LoginBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<AuthUser> {
    try {
      const { token, expiresAt, user } = await this.loginUser.execute(body, clientIp(request));
      response.cookie(SESSION_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: this.config.secureCookie,
        path: '/',
        expires: expiresAt,
      });
      return user;
    } catch (error) {
      throw mapError(error);
    }
  }

  @Post('logout')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Sessão revogada no servidor.' })
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    await this.logoutUser.execute(readCookie(request.headers.cookie, SESSION_COOKIE_NAME));
    response.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.secureCookie,
      path: '/',
    });
  }

  @Get('me')
  @ApiOkResponse({ description: 'Usuário da sessão atual.' })
  me(@CurrentUser() user: AuthUser): AuthUser {
    return user;
  }
}
