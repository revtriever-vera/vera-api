import { Injectable } from '@nestjs/common';
import { DelayedError } from 'bullmq';
import { HandleJobFailure } from '../../../../core/queue/handle-job-failure.decorator';
import { QueueEnvelope, QueueHandlerPort, RunningJob } from '../../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { NoticeDeliveryApplication } from '../../application/notice-delivery.application';
import type { SummaryRunOutcome } from '../../services/notice-summary-runner.service';
import { noticeSummaryPayloadSchema } from '../../validation/notices.schemas';

@Injectable()
export class NoticeSummaryHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.notices;
    public readonly type: string = MESSAGE_TYPES.noticeSummaryDue;

    public constructor(private readonly delivery: NoticeDeliveryApplication) {
        super();
    }

    @HandleJobFailure()
    public async handle(envelope: QueueEnvelope, job?: RunningJob): Promise<void> {
        const parsed: ReturnType<typeof noticeSummaryPayloadSchema.safeParse> = noticeSummaryPayloadSchema.safeParse(envelope.payload);
        if (!parsed.success) {
            return;
        }
        const outcome: SummaryRunOutcome = await this.delivery.runSummary(parsed.data.companyId, parsed.data.date);
        if (outcome.deferUntil !== null && job !== undefined) {
            await job.moveToDelayed(outcome.deferUntil.getTime());
            throw new DelayedError('weekly summary waits for its time');
        }
    }

    public async handleJobFailure(envelope: QueueEnvelope, error: unknown): Promise<void> {
        const parsed: ReturnType<typeof noticeSummaryPayloadSchema.safeParse> = noticeSummaryPayloadSchema.safeParse(envelope.payload);
        if (parsed.success) {
            await this.delivery.abandonSummary(parsed.data.companyId, parsed.data.date, error);
        }
    }
}

@Injectable()
export class NoticeSummaryBackfillHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.notices;
    public readonly type: string = MESSAGE_TYPES.noticeSummaryBackfillRequested;

    public constructor(private readonly delivery: NoticeDeliveryApplication) {
        super();
    }

    public async handle(_envelope: QueueEnvelope): Promise<void> {
        await this.delivery.backfillSummaries();
    }
}
