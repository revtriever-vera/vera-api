import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { LogService } from '../../../core/observability/log.service';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import { HOLDINGS_CHANGED_SOURCES, HoldingsChangedPayload } from '../../../shared/events/holdings-changed.types';

const LOG_IDENTIFIER: string = 'portfolio-holdings-changed';

@Injectable()
export class FixedIncomeHoldingsEventsService {
    public constructor(
        private readonly publisher: QueuePublisherPort,
        private readonly context: AppContext,
        private readonly logs: LogService
    ) {}

    public async changed(): Promise<void> {
        const companyId: string | undefined = this.context.getOrNull()?.companyId;
        if (companyId === undefined) {
            return;
        }
        const payload: HoldingsChangedPayload = { companyId };
        try {
            await this.publisher.publish(QUEUES.portfolioHistory, MESSAGE_TYPES.portfolioHoldingsChanged, payload);
        } catch (error: unknown) {
            this.logs.warn({
                message: 'holdings change could not be published',
                identifier: LOG_IDENTIFIER,
                meta: { source: HOLDINGS_CHANGED_SOURCES.fixedIncome },
                error
            });
        }
    }
}
