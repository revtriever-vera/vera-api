import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { AllocationApplicationModule } from '../../allocation/application/allocation-application.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { PortfolioApplicationModule } from '../../portfolio/application/portfolio-application.module';
import { PositionsApplicationModule } from '../../positions/application/positions-application.module';
import { SpendingCategoriesApplicationModule } from '../../spending-categories/application/spending-categories-application.module';
import { PortfolioWatchApplicationModule } from '../../portfolio-watch/application/portfolio-watch-application.module';
import { SpendingSummaryApplicationModule } from '../../spending-summary/application/spending-summary-application.module';
import { TransactionsApplicationModule } from '../../transactions/application/transactions-application.module';
import { NoticesApplicationModule } from '../../notices/application/notices-application.module';
import { SelfSustainDomainModule } from '../domain/self-sustain-domain.module';
import { SustainCoverageHistoryService } from '../services/sustain-coverage-history.service';
import { SustainMilestoneNoticeRegistrar } from '../services/sustain-milestone-notice.registrar';
import { SustainMilestonesApplication } from './sustain-milestones.application';
import { SustainLogService } from '../services/sustain-log.service';
import { SustainOnboardingSpeech } from '../services/sustain-onboarding.speech';
import { SustainProjectionService } from '../services/sustain-projection.service';
import { SustainReaderService } from '../services/sustain-reader.service';
import { SustainTextService } from '../services/sustain-text.service';
import { SelfSustainTool } from '../services/self-sustain.tool';
import { SustainSettingsApplication } from './sustain-settings.application';
import { SustainApplication } from './sustain.application';

@Module({
    imports: [
        ContextModule,
        ObservabilityModule,
        IdentityApplicationModule,
        AllocationApplicationModule,
        PortfolioApplicationModule,
        PositionsApplicationModule,
        SpendingCategoriesApplicationModule,
        PortfolioWatchApplicationModule,
        SpendingSummaryApplicationModule,
        TransactionsApplicationModule,
        NoticesApplicationModule,
        SelfSustainDomainModule
    ],
    providers: [
        SustainApplication,
        SustainSettingsApplication,
        SustainReaderService,
        SustainProjectionService,
        SustainLogService,
        SustainTextService,
        SustainOnboardingSpeech,
        SelfSustainTool,
        SustainMilestonesApplication,
        SustainCoverageHistoryService,
        SustainMilestoneNoticeRegistrar
    ],
    exports: [
        SustainApplication,
        SustainSettingsApplication,
        SustainMilestonesApplication,
        SustainReaderService,
        SustainProjectionService,
        SustainTextService,
        SustainCoverageHistoryService
    ]
})
export class SelfSustainApplicationModule {}
