import { Controller, HttpCode, HttpStatus, Post, RawBodyRequest, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Request } from 'express';
import { MalvoWebhookApplication } from '../../application/malvo-webhook.application';
import { MALVO_WEBHOOK_PATH } from '../../domain/bank-connections.types';

export const MALVO_SIGNATURE_HEADER: string = 'malvo-signature';

export function malvoSignatureOf(request: Request): string | null {
    const header: string | string[] | undefined = request.headers[MALVO_SIGNATURE_HEADER];
    return typeof header === 'string' ? header : null;
}

@ApiExcludeController()
@Controller(MALVO_WEBHOOK_PATH)
export class MalvoWebhookController {
    public constructor(private readonly application: MalvoWebhookApplication) {}

    @Post()
    @HttpCode(HttpStatus.OK)
    public async receive(@Req() request: RawBodyRequest<Request>): Promise<{ received: true }> {
        await this.application.receive(request.rawBody, malvoSignatureOf(request));
        return { received: true };
    }
}
