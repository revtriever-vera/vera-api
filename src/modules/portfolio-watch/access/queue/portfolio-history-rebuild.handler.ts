import { Injectable } from '@nestjs/common';
import { HandleJobFailure } from '../../../../core/queue/handle-job-failure.decorator';
import { JobMutex } from '../../../../core/queue/job-mutex.decorator';
import { QueueEnvelope, QueueHandlerPort, RunningJob } from '../../../../core/queue/queue.types';
import { RedisConnection } from '../../../../core/queue/redis.connection';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { PortfolioHistoryRebuildApplication } from '../../application/portfolio-history-rebuild.application';
import { historyRebuildPayloadSchema } from '../../validation/portfolio-watch.schemas';

const UNKNOWN_COMPANY: string = 'unknown';
const MUTEX_DELAY_MS: number = 30_000;

function companyOf(envelope: unknown): string {
    const companyId: unknown = (envelope as { payload?: { companyId?: unknown } } | null)?.payload?.companyId;
    return typeof companyId === 'string' ? companyId : UNKNOWN_COMPANY;
}

@Injectable()
export class PortfolioHistoryRebuildHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.portfolioHistory;
    public readonly type: string = MESSAGE_TYPES.portfolioHistoryRebuildRequested;

    public constructor(
        private readonly application: PortfolioHistoryRebuildApplication,
        public readonly redis: RedisConnection
    ) {
        super();
    }

    @JobMutex({ lockKey: 'portfolio-history-rebuild', identify: companyOf, delayMs: MUTEX_DELAY_MS })
    @HandleJobFailure()
    public async handle(envelope: QueueEnvelope, _job?: RunningJob): Promise<void> {
        const parsed: ReturnType<typeof historyRebuildPayloadSchema.safeParse> = historyRebuildPayloadSchema.safeParse(envelope.payload);
        if (parsed.success) {
            await this.application.rebuild(parsed.data.companyId);
        }
    }

    public async handleJobFailure(envelope: QueueEnvelope, error: unknown): Promise<void> {
        const parsed: ReturnType<typeof historyRebuildPayloadSchema.safeParse> = historyRebuildPayloadSchema.safeParse(envelope.payload);
        if (parsed.success) {
            await this.application.fail(parsed.data.companyId, error);
        }
    }
}
