import { Module } from '@nestjs/common';
import { QueueModule } from '../../../../core/queue/queue.module';
import { PortfolioWatchApplicationModule } from '../../application/portfolio-watch-application.module';
import { PortfolioHistoryRebuildHandler } from './portfolio-history-rebuild.handler';
import { PortfolioHistorySchedulerHandler } from './portfolio-history-scheduler.handler';
import { PortfolioSimulationPricesHandler } from './portfolio-simulation-prices.handler';
import { PortfolioWatchDailyHandler } from './portfolio-watch-daily.handler';
import { PortfolioWatchMonthlyReviewHandler } from './portfolio-watch-monthly-review.handler';
import { PortfolioWatchSnapshotHandler } from './portfolio-watch-snapshot.handler';
import { PortfolioWatchWeeklyChangesHandler } from './portfolio-watch-weekly-changes.handler';

@Module({
    imports: [PortfolioWatchApplicationModule, QueueModule],
    providers: [
        PortfolioWatchSnapshotHandler,
        PortfolioWatchMonthlyReviewHandler,
        PortfolioWatchDailyHandler,
        PortfolioWatchWeeklyChangesHandler,
        PortfolioHistorySchedulerHandler,
        PortfolioHistoryRebuildHandler,
        PortfolioSimulationPricesHandler
    ]
})
export class PortfolioWatchQueueModule {}
