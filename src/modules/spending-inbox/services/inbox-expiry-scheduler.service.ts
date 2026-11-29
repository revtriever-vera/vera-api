import { Injectable } from '@nestjs/common';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import { EXPIRY_MARGIN_MS, InboxItem } from '../domain/spending-inbox.types';
import { SpendingInboxLogService } from './spending-inbox-log.service';

@Injectable()
export class InboxExpiryScheduler {
    public constructor(
        private readonly publisher: QueuePublisherPort,
        private readonly logs: SpendingInboxLogService
    ) {}

    public async schedule(item: InboxItem, now: Date): Promise<void> {
        const delayMs: number = Math.max(0, item.expiresAt.getTime() - now.getTime()) + EXPIRY_MARGIN_MS;
        try {
            await this.publisher.publish(
                QUEUES.spendingInbox,
                MESSAGE_TYPES.spendingInboxItemExpired,
                { itemId: item.id },
                { jobId: `spending-inbox-item-expired-${item.id}`, delayMs }
            );
        } catch (error: unknown) {
            this.logs.expiryNotScheduled(item.id, error instanceof Error ? error.name : 'unknown');
        }
    }
}
