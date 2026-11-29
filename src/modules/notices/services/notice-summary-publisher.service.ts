import { Injectable } from '@nestjs/common';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import { DeliverySlot } from '../domain/notices.types';

export interface NoticeSummaryPayload {
    readonly companyId: string;
    readonly date: string;
}

const HOUR_MS: number = 3_600_000;

export function summaryJobId(companyId: string, date: string): string {
    return `notices-summary-${companyId}-${date}`;
}

export function summaryBackfillJobId(now: Date): string {
    return `notices-summary-backfill-${String(Math.floor(now.getTime() / HOUR_MS))}`;
}

@Injectable()
export class NoticeSummaryPublisher {
    public constructor(private readonly publisher: QueuePublisherPort) {}

    public async schedule(companyId: string, slot: DeliverySlot, now: Date): Promise<void> {
        const payload: NoticeSummaryPayload = { companyId, date: slot.date };
        await this.publisher.publish(QUEUES.notices, MESSAGE_TYPES.noticeSummaryDue, payload, {
            jobId: summaryJobId(companyId, slot.date),
            delayMs: Math.max(0, slot.at.getTime() - now.getTime())
        });
    }

    public async cancel(companyId: string, date: string): Promise<void> {
        await this.publisher.remove(QUEUES.notices, summaryJobId(companyId, date));
    }

    public async requestBackfill(now: Date): Promise<void> {
        await this.publisher.publish(
            QUEUES.notices,
            MESSAGE_TYPES.noticeSummaryBackfillRequested,
            {},
            { jobId: summaryBackfillJobId(now) }
        );
    }
}
