import { Module } from '@nestjs/common';
import { PortfolioWatchRepositoryModule } from '../repositories/portfolio-watch-repository.module';
import { MonthlyReviewDomain } from './monthly-review.domain';
import { PortfolioHistoryRebuildDomain } from './portfolio-history-rebuild.domain';
import { PortfolioIncomeLedgerDomain } from './portfolio-income-ledger.domain';
import { PortfolioMonthlySnapshotDomain } from './portfolio-monthly-snapshot.domain';

@Module({
    imports: [PortfolioWatchRepositoryModule],
    providers: [PortfolioMonthlySnapshotDomain, PortfolioIncomeLedgerDomain, MonthlyReviewDomain, PortfolioHistoryRebuildDomain],
    exports: [PortfolioMonthlySnapshotDomain, PortfolioIncomeLedgerDomain, MonthlyReviewDomain, PortfolioHistoryRebuildDomain]
})
export class PortfolioWatchDomainModule {}
