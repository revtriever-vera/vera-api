import { Injectable } from '@nestjs/common';
import { DelayedError } from 'bullmq';
import { HandleJobFailure } from '../../../../core/queue/handle-job-failure.decorator';
import { QueueEnvelope, QueueHandlerPort, RunningJob } from '../../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { DeliveryOutcome, NoticeDeliveryApplication } from '../../application/notice-delivery.application';
import { noticeDeliveryPayloadSchema } from '../../validation/notices.schemas';

@Injectable()
export class NoticeDeliveryHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.notices;
    public readonly type: string = MESSAGE_TYPES.noticeDeliveryDue;

    public constructor(private readonly delivery: NoticeDeliveryApplication) {
        super();
    }

    @HandleJobFailure()
    public async handle(envelope: QueueEnvelope, job?: RunningJob): Promise<void> {
        const parsed: ReturnType<typeof noticeDeliveryPayloadSchema.safeParse> = noticeDeliveryPayloadSchema.safeParse(envelope.payload);
        if (!parsed.success) {
            return;
        }
        const outcome: DeliveryOutcome = await this.delivery.deliver(parsed.data.companyId, parsed.data.userId, parsed.data.date);
        if (outcome.deferUntil !== null && job !== undefined) {
            await job.moveToDelayed(outcome.deferUntil.getTime());
            throw new DelayedError('notice delivery waits for the window');
        }
    }

    public async handleJobFailure(envelope: QueueEnvelope, error: unknown): Promise<void> {
        const parsed: ReturnType<typeof noticeDeliveryPayloadSchema.safeParse> = noticeDeliveryPayloadSchema.safeParse(envelope.payload);
        if (parsed.success) {
            await this.delivery.abandon(parsed.data.companyId, parsed.data.userId, parsed.data.date, error);
        }
    }
}
