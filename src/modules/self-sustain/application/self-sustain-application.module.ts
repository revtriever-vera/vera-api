import { Module } from '@nestjs/common';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { AllocationApplicationModule } from '../../allocation/application/allocation-application.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { PortfolioApplicationModule } from '../../portfolio/application/portfolio-application.module';
import { PortfolioWatchApplicationModule } from '../../portfolio-watch/application/portfolio-watch-application.module';
import { SpendingSummaryApplicationModule } from '../../spending-summary/application/spending-summary-application.module';
import { TransactionsApplicationModule } from '../../transactions/application/transactions-application.module';
import { SustainLogService } from '../services/sustain-log.service';
import { SustainReaderService } from '../services/sustain-reader.service';
import { SustainApplication } from './sustain.application';

@Module({
    imports: [
        ObservabilityModule,
        IdentityApplicationModule,
        AllocationApplicationModule,
        PortfolioApplicationModule,
        PortfolioWatchApplicationModule,
        SpendingSummaryApplicationModule,
        TransactionsApplicationModule
    ],
    providers: [SustainApplication, SustainReaderService, SustainLogService],
    exports: [SustainApplication, SustainReaderService]
})
export class SelfSustainApplicationModule {}
