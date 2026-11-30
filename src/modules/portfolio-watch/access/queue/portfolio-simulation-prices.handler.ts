import { Injectable } from '@nestjs/common';
import { JobMutex } from '../../../../core/queue/job-mutex.decorator';
import { QueueEnvelope, QueueHandlerPort, RunningJob } from '../../../../core/queue/queue.types';
import { RedisConnection } from '../../../../core/queue/redis.connection';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { PortfolioSimulationPricesApplication } from '../../application/portfolio-simulation-prices.application';
import { historyRebuildPayloadSchema } from '../../validation/portfolio-watch.schemas';

const UNKNOWN_COMPANY: string = 'unknown';
const MUTEX_DELAY_MS: number = 20_000;

function companyOf(envelope: unknown): string {
    const companyId: unknown = (envelope as { payload?: { companyId?: unknown } } | null)?.payload?.companyId;
    return typeof companyId === 'string' ? companyId : UNKNOWN_COMPANY;
}

@Injectable()
export class PortfolioSimulationPricesHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.portfolioHistory;
    public readonly type: string = MESSAGE_TYPES.portfolioSimulationPricesRequested;

    public constructor(
        private readonly application: PortfolioSimulationPricesApplication,
        public readonly redis: RedisConnection
    ) {
        super();
    }

    @JobMutex({ lockKey: 'portfolio-simulation-prices', identify: companyOf, delayMs: MUTEX_DELAY_MS })
    public async handle(envelope: QueueEnvelope, _job?: RunningJob): Promise<void> {
        const parsed: ReturnType<typeof historyRebuildPayloadSchema.safeParse> = historyRebuildPayloadSchema.safeParse(envelope.payload);
        if (parsed.success) {
            await this.application.ensurePrices(parsed.data.companyId);
        }
    }
}
