import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import {
    InvalidWebhookPayloadError,
    SyncQueueUnavailableError,
    WebhookNotFoundError,
    WebhookUnauthorizedError
} from '../domain/bank-connections.errors';
import {
    MALVO_WEBHOOK_EVENTS,
    MalvoWebhookEvent,
    MalvoWebhookPayload,
    WEBHOOK_EVENT_ATTEMPTS,
    WEBHOOK_EVENT_BACKOFF_MS
} from '../domain/bank-connections.types';
import { BankConnectionsLogService } from '../services/bank-connections-log.service';
import { webhookEventJobId } from '../services/bank-sync-publisher.service';
import { MalvoAvailabilityService } from '../services/malvo-availability.service';
import { MalvoSignatureRefusal, MalvoWebhookVerifierService } from '../services/malvo-webhook-verifier.service';
import { MalvoWebhookService, WebhookDirective } from '../services/malvo-webhook.service';
import { MalvoWebhookBody, malvoWebhookBodySchema } from '../validation/bank-connections.schemas';

export type { WebhookDirective };

const HANDLED_EVENTS: ReadonlySet<string> = new Set<string>(Object.values(MALVO_WEBHOOK_EVENTS));

function isHandledEvent(event: string): event is MalvoWebhookEvent {
    return HANDLED_EVENTS.has(event);
}

function parseJsonBody(rawBody: Buffer | undefined): unknown {
    if (rawBody === undefined) {
        throw new InvalidWebhookPayloadError();
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
        throw new InvalidWebhookPayloadError();
    }
    return parsed;
}

@Injectable()
export class MalvoWebhookApplication {
    public constructor(
        private readonly availability: MalvoAvailabilityService,
        private readonly verifier: MalvoWebhookVerifierService,
        private readonly processor: MalvoWebhookService,
        private readonly publisher: QueuePublisherPort,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async receive(rawBody: Buffer | undefined, signature: string | null): Promise<void> {
        if (this.availability.driver !== 'live') {
            throw new WebhookNotFoundError();
        }
        this.assertSignature(rawBody, signature);
        const body: MalvoWebhookBody = this.parseBody(rawBody);
        if (!isHandledEvent(body.event)) {
            this.logs.webhookIgnored(body.event, body.eventId, 'unhandled_event');
            return;
        }
        if (body.itemId === undefined) {
            this.logs.webhookIgnored(body.event, body.eventId, 'missing_item_id');
            return;
        }
        await this.enqueue({ event: body.event, eventId: body.eventId, itemId: body.itemId });
    }

    public async process(payload: unknown): Promise<WebhookDirective> {
        return this.processor.process(payload);
    }

    private assertSignature(rawBody: Buffer | undefined, signature: string | null): void {
        const refusal: MalvoSignatureRefusal | null = this.verifier.refusalOf(rawBody ?? Buffer.alloc(0), signature);
        if (refusal !== null) {
            this.logs.webhookRefused(refusal);
            throw new WebhookUnauthorizedError();
        }
    }

    private parseBody(rawBody: Buffer | undefined): MalvoWebhookBody {
        let json: unknown;
        try {
            json = parseJsonBody(rawBody);
        } catch (error: unknown) {
            this.logs.webhookInvalidPayload();
            throw error;
        }
        const parsed: z.SafeParseReturnType<unknown, MalvoWebhookBody> = malvoWebhookBodySchema.safeParse(json);
        if (!parsed.success) {
            this.logs.webhookInvalidPayload();
            throw new InvalidWebhookPayloadError();
        }
        return parsed.data;
    }

    private async enqueue(payload: MalvoWebhookPayload): Promise<void> {
        try {
            await this.publisher.publish(QUEUES.bankConnections, MESSAGE_TYPES.bankConnectionsWebhookReceived, payload, {
                jobId: webhookEventJobId(payload.eventId),
                attempts: WEBHOOK_EVENT_ATTEMPTS,
                backoffDelayMs: WEBHOOK_EVENT_BACKOFF_MS,
                replaceExisting: false,
                retryFailed: true
            });
            this.logs.webhookAccepted(payload.event, payload.eventId);
        } catch (error: unknown) {
            this.logs.webhookPublishFailed(payload.event, payload.eventId, error);
            throw new SyncQueueUnavailableError();
        }
    }
}
