import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { RawBodyRequest } from './github-webhook-raw-body.js';
import { Public } from '../../../auth/interface/http/public.decorator.js';
import {
  GithubWebhookBusyError,
  GithubWebhookNotConfiguredError,
  GithubWebhookPayloadError,
  GithubWebhookSignatureError,
} from '../../domain/errors.js';
import { ReceiveGithubEventUseCase } from '../../application/use-cases/receive-github-event.use-case.js';

/**
 * Receptor dos webhooks do GitHub (spec 0015, B). É público (sem sessão): a autenticação é a assinatura HMAC do
 * corpo bruto, conferida no caso de uso.
 */
@ApiTags('webhooks')
@Controller('webhooks')
export class GithubWebhookController {
  constructor(private readonly receiveEvent: ReceiveGithubEventUseCase) {}

  @Public()
  @Post('github')
  @HttpCode(202)
  @ApiOkResponse({ description: 'Entrega aceita (202), ignorada (202) ou repetida/ping (200).' })
  async receive(
    @Req() request: Request & Pick<RawBodyRequest, 'rawBody'>,
    @Res({ passthrough: true }) response: Response,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Headers('x-github-event') event: string | undefined,
    @Headers('x-github-delivery') deliveryId: string | undefined,
  ): Promise<unknown> {
    try {
      const result = await this.receiveEvent.execute({ rawBody: request.rawBody, signature, event, deliveryId });
      response.status(result.status);
      return result.body;
    } catch (error) {
      if (error instanceof GithubWebhookNotConfiguredError) throw new ServiceUnavailableException('Webhook do GitHub não configurado.');
      if (error instanceof GithubWebhookSignatureError) throw new UnauthorizedException('Assinatura inválida.');
      if (error instanceof GithubWebhookPayloadError) {
        if (error.tooLarge) throw new PayloadTooLargeException('Corpo grande demais.');
        throw new BadRequestException('Corpo inválido: envie application/json.');
      }
      if (error instanceof GithubWebhookBusyError) throw new ServiceUnavailableException({ error: 'ocupado' });
      throw error;
    }
  }
}
