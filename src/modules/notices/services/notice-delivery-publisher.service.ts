import { Injectable } from '@nestjs/common';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import { DeliverySlot } from '../domain/notices.types';

export interface NoticeDeliveryPayload {
    readonly companyId: string;
    readonly userId: string;
    readonly date: string;
}

export function deliveryJobId(userId: string, date: string): string {
    return `notices-delivery-${userId}-${date}`;
}

@Injectable()
export class NoticeDeliveryPublisher {
    public constructor(private readonly publisher: QueuePublisherPort) {}

    public async schedule(companyId: string, userId: string, slot: DeliverySlot, now: Date): Promise<void> {
        const payload: NoticeDeliveryPayload = { companyId, userId, date: slot.date };
        await this.publisher.publish(QUEUES.notices, MESSAGE_TYPES.noticeDeliveryDue, payload, {
            jobId: deliveryJobId(userId, slot.date),
            delayMs: Math.max(0, slot.at.getTime() - now.getTime()),
            replaceExisting: true
        });
    }

    public async cancel(userId: string, date: string): Promise<void> {
        await this.publisher.remove(QUEUES.notices, deliveryJobId(userId, date));
    }
}
