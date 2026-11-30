import { Injectable } from '@nestjs/common';
import { QueueEnvelope, QueueHandlerPort } from '../../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { PortfolioHistoryRebuildApplication } from '../../application/portfolio-history-rebuild.application';
import { PortfolioSimulationPricesApplication } from '../../application/portfolio-simulation-prices.application';
import { historyRebuildPayloadSchema } from '../../validation/portfolio-watch.schemas';

@Injectable()
export class PortfolioHistorySchedulerHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.portfolioHistory;
    public readonly type: string = MESSAGE_TYPES.portfolioHoldingsChanged;

    public constructor(
        private readonly application: PortfolioHistoryRebuildApplication,
        private readonly simulation: PortfolioSimulationPricesApplication
    ) {
        super();
    }

    public async handle(envelope: QueueEnvelope): Promise<void> {
        const parsed: ReturnType<typeof historyRebuildPayloadSchema.safeParse> = historyRebuildPayloadSchema.safeParse(envelope.payload);
        if (parsed.success) {
            await this.application.schedule(parsed.data.companyId);
            await this.simulation.request(parsed.data.companyId);
        }
    }
}
