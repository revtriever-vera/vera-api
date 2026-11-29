import { Injectable } from '@nestjs/common';
import { PublishOptions, QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import { InboxReceivingFailedError } from '../domain/spending-inbox.errors';
import { EXPIRY_MARGIN_MS } from '../domain/spending-inbox.types';
import { SpendingInboxLogService } from './spending-inbox-log.service';

@Injectable()
export class InboxItemJobs {
    public constructor(
        private readonly publisher: QueuePublisherPort,
        private readonly logs: SpendingInboxLogService
    ) {}

    public async scheduleExpiry(itemId: string, expiresAt: Date, now: Date): Promise<void> {
        const delayMs: number = Math.max(0, expiresAt.getTime() - now.getTime()) + EXPIRY_MARGIN_MS;
        try {
            await this.publish(MESSAGE_TYPES.spendingInboxItemExpired, itemId, { jobId: `spending-inbox-item-expired-${itemId}`, delayMs });
        } catch (error: unknown) {
            this.logs.expiryNotScheduled(itemId, error instanceof Error ? error.name : 'unknown');
            throw new InboxReceivingFailedError(error);
        }
    }

    public async announceArrival(itemId: string): Promise<void> {
        try {
            await this.publish(MESSAGE_TYPES.spendingInboxItemReceived, itemId, { jobId: `spending-inbox-item-received-${itemId}` });
        } catch (error: unknown) {
            this.logs.arrivalNotPublished(itemId, error instanceof Error ? error.name : 'unknown');
            throw new InboxReceivingFailedError(error);
        }
    }

    public async announceAcceptance(itemId: string, now: Date): Promise<boolean> {
        try {
            await this.publish(MESSAGE_TYPES.spendingInboxItemReceived, itemId, {
                jobId: `spending-inbox-item-accepted-${itemId}-${String(now.getTime())}`
            });
            return true;
        } catch (error: unknown) {
            this.logs.acceptanceNotPublished(itemId, error instanceof Error ? error.name : 'unknown');
            return false;
        }
    }

    private async publish(type: string, itemId: string, options: PublishOptions): Promise<void> {
        await this.publisher.publish(QUEUES.spendingInbox, type, { itemId }, options);
    }
}
