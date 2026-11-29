import { Body, Controller, HttpCode, HttpStatus, Inject, Post, RawBodyRequest, Req } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { ApiBody, ApiConsumes, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { RateLimit, RateLimitSubject } from '../../../../core/throttle/rate-limit.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { InboundEmailApplication } from '../../application/inbound-email.application';
import { spendingInboxConfig } from '../../config/spending-inbox.config';
import {
    CheckBodyDto,
    CheckResult,
    checkBodySchema,
    checkResultSchema,
    ReceiveResult,
    receiveResultSchema
} from '../../validation/spending-inbox.schemas';
import { headerOf, readRawMessage } from './raw-message.reader';

export const INBOUND_SIGNATURE_HEADER: string = 'x-vera-signature';
export const INBOUND_RECIPIENT_HEADER: string = 'x-vera-recipient';
const CHECK_BODY_LIMIT_BYTES: number = 16 * 1024;
const ONE_MINUTE_SECONDS: number = 60;
const CHECKS_PER_IP_PER_MINUTE: number = 300;
const MESSAGES_PER_IP_PER_MINUTE: number = 60;

function ipOf(subject: RateLimitSubject): string | null {
    return subject.ip;
}

const THROTTLED_EXAMPLE: Record<string, unknown> = { type: 'core.too_many_attempts', title: 'TooManyAttemptsError', status: 429 };

const SIGNATURE_DOC: string =
    'HMAC-SHA256 with the secret shared with the e-mail Worker, as `t=<unix seconds>,v1=<hex>`. More than five minutes away from ' +
    'the API clock is refused.';
const UNAVAILABLE_EXAMPLE: Record<string, unknown> = {
    type: 'inbox.receiving_unavailable',
    title: 'InboxReceivingUnavailableError',
    status: 503
};
const SIGNATURE_EXAMPLE: Record<string, unknown> = {
    type: 'inbox.invalid_signature',
    title: 'InboxSignatureInvalidError',
    status: 401,
    meta: { reason: 'stale' }
};

@ApiTags('spending')
@Controller('inbound/email')
export class InboundEmailController {
    public constructor(
        private readonly inbound: InboundEmailApplication,
        @Inject(spendingInboxConfig.KEY) private readonly config: ConfigType<typeof spendingInboxConfig>
    ) {}

    @Post('check')
    @HttpCode(HttpStatus.OK)
    @RateLimit({ key: 'inbound-email-check', limit: CHECKS_PER_IP_PER_MINUTE, windowSeconds: ONE_MINUTE_SECONDS, identify: ipOf })
    @ApiOperation({
        summary: 'Tell the e-mail Worker whether a recipient may receive a message',
        description:
            'Public route called by the Cloudflare e-mail Worker before it forwards a message. Signed over `<t>.<raw JSON body>`. ' +
            'Answers accept, or reject with the reason: unknown or rotated code, receiving turned off, message above the size ' +
            'ceiling, or the address already received its daily limit of messages. The answer never carries the address or the account.'
    })
    @ApiHeader({ name: INBOUND_SIGNATURE_HEADER, required: true, description: SIGNATURE_DOC })
    @ApiZodBody(checkBodySchema)
    @ApiZodResponse({
        status: 200,
        description: 'The decision',
        schema: checkResultSchema,
        example: { decision: 'reject', reason: 'daily_limit' }
    })
    @ApiProblemResponse({ status: 400, description: 'Invalid body (zod validation details in meta.errors)' })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing, wrong or stale signature (inbox.invalid_signature)',
        example: SIGNATURE_EXAMPLE
    })
    @ApiProblemResponse({
        status: 503,
        description: 'The signing secret or the e-mail domain is not configured (inbox.receiving_unavailable)',
        example: UNAVAILABLE_EXAMPLE
    })
    @ApiProblemResponse({
        status: 429,
        description: 'More than 300 checks in a minute from the same IP (core.too_many_attempts)',
        example: THROTTLED_EXAMPLE
    })
    public async check(@Req() request: RawBodyRequest<Request>, @Body() body: CheckBodyDto): Promise<CheckResult> {
        const raw: Buffer = await readRawMessage(request, CHECK_BODY_LIMIT_BYTES);
        return this.inbound.check({ raw, signature: headerOf(request, INBOUND_SIGNATURE_HEADER) }, body);
    }

    @Post()
    @HttpCode(HttpStatus.OK)
    @RateLimit({ key: 'inbound-email-receive', limit: MESSAGES_PER_IP_PER_MINUTE, windowSeconds: ONE_MINUTE_SECONDS, identify: ipOf })
    @ApiOperation({
        summary: 'Receive a raw e-mail message for the account of its recipient',
        description:
            'Public route called by the e-mail Worker with the raw RFC 822 message as the body and the envelope recipient in ' +
            '`X-Vera-Recipient`. Signed over `<t>.<recipient>\\n<raw body>`. The checks of /inbound/email/check run again. The sender ' +
            'is the From header: a member login e-mail or an accepted sender is known, anyone else is new. Only OFX, CSV, PDF and ' +
            'image attachments up to 5 MB each, at most 5, are kept, sealed; the body, links and HTML are never stored or followed. ' +
            'The same Message-ID twice returns the stored item. An item nobody confirms is deleted with its attachments after 7 days.'
    })
    @ApiHeader({ name: INBOUND_SIGNATURE_HEADER, required: true, description: SIGNATURE_DOC })
    @ApiHeader({ name: INBOUND_RECIPIENT_HEADER, required: true, description: 'Envelope recipient (extrato+<code>@<domain>)' })
    @ApiConsumes('message/rfc822')
    @ApiBody({ schema: { type: 'string', format: 'binary' }, description: 'The raw message' })
    @ApiZodResponse({
        status: 200,
        description: 'Stored, or already stored',
        schema: receiveResultSchema,
        example: { itemId: '0199c3a0-7777-7c52-9d0e-3f6a1b2c4d5e', duplicate: false }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing, wrong or stale signature (inbox.invalid_signature)',
        example: SIGNATURE_EXAMPLE
    })
    @ApiProblemResponse({
        status: 413,
        description: 'Content-Length or body above the message ceiling, refused before reading it all (inbox.message_too_large)',
        example: { type: 'inbox.message_too_large', title: 'InboxMessageTooLargeError', status: 413, meta: { maxBytes: 15728640 } }
    })
    @ApiProblemResponse({
        status: 422,
        description:
            'Refused for the recipient (inbox.message_refused, meta.reason as in /inbound/email/check), or not a readable message ' +
            'with a From header, or no recipient header (inbox.invalid_message, meta.reason)',
        example: { type: 'inbox.message_refused', title: 'InboxMessageRefusedError', status: 422, meta: { reason: 'disabled' } }
    })
    @ApiProblemResponse({
        status: 503,
        description:
            'The signing secret or the e-mail domain is not configured, checked before reading the body (inbox.receiving_unavailable), ' +
            'or the deadline of the item could not be scheduled and nothing was written (inbox.receiving_failed)',
        example: UNAVAILABLE_EXAMPLE
    })
    @ApiProblemResponse({
        status: 429,
        description: 'More than 60 messages in a minute from the same IP (core.too_many_attempts)',
        example: THROTTLED_EXAMPLE
    })
    public async receive(@Req() request: RawBodyRequest<Request>): Promise<ReceiveResult> {
        this.inbound.assertAvailable();
        const raw: Buffer = await readRawMessage(request, this.config.INBOX_MAX_MESSAGE_BYTES);
        return this.inbound.receive(
            { raw, signature: headerOf(request, INBOUND_SIGNATURE_HEADER) },
            headerOf(request, INBOUND_RECIPIENT_HEADER)
        );
    }
}
