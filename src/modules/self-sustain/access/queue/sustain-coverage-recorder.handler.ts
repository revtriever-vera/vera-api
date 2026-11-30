import { Injectable } from '@nestjs/common';
import { QueueEnvelope, QueueHandlerPort } from '../../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { SustainMilestonesApplication } from '../../application/sustain-milestones.application';
import { reviewRecordedPayloadSchema } from '../../validation/sustain-milestones.schemas';

@Injectable()
export class SustainCoverageRecorderHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.selfSustain;
    public readonly type: string = MESSAGE_TYPES.portfolioWatchMonthlyReviewRecorded;

    public constructor(private readonly application: SustainMilestonesApplication) {
        super();
    }

    public async handle(envelope: QueueEnvelope): Promise<void> {
        const parsed: ReturnType<typeof reviewRecordedPayloadSchema.safeParse> = reviewRecordedPayloadSchema.safeParse(envelope.payload);
        if (parsed.success) {
            await this.application.recordMonth(parsed.data.companyId, parsed.data.month);
        }
    }
}
