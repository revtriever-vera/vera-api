import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { ConcentrationApplicationModule } from '../../concentration/application/concentration-application.module';
import { FixedIncomeCoverageApplicationModule } from '../../fixed-income-coverage/application/fixed-income-coverage-application.module';
import { FixedIncomeScheduleApplicationModule } from '../../fixed-income-schedule/application/fixed-income-schedule-application.module';
import { GoalsApplicationModule } from '../../goals/application/goals-application.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { PortfolioApplicationModule } from '../../portfolio/application/portfolio-application.module';
import { SpendingCategoriesApplicationModule } from '../../spending-categories/application/spending-categories-application.module';
import { SpendingCutsApplicationModule } from '../../spending-cuts/application/spending-cuts-application.module';
import { SpendingSummaryApplicationModule } from '../../spending-summary/application/spending-summary-application.module';
import { StudyFeedService } from '../services/study-feed.service';
import { StudyLibraryService } from '../services/study-library.service';
import { StudyFactsReaderService } from '../services/study-facts-reader.service';
import { StudyLogService } from '../services/study-log.service';
import { StudyPortfolioFactsService } from '../services/study-portfolio-facts.service';
import { StudySpendingFactsService } from '../services/study-spending-facts.service';
import { StudySuggestionsService } from '../services/study-suggestions.service';
import { StudyMaterialsApplication } from './study-materials.application';
import { StudySuggestionsApplication } from './study-suggestions.application';

@Module({
    imports: [
        IdentityApplicationModule,
        ContextModule,
        ObservabilityModule,
        PortfolioApplicationModule,
        ConcentrationApplicationModule,
        FixedIncomeCoverageApplicationModule,
        FixedIncomeScheduleApplicationModule,
        SpendingSummaryApplicationModule,
        SpendingCutsApplicationModule,
        SpendingCategoriesApplicationModule,
        GoalsApplicationModule
    ],
    providers: [
        StudyMaterialsApplication,
        StudySuggestionsApplication,
        StudySuggestionsService,
        StudyLibraryService,
        StudyFeedService,
        StudyFactsReaderService,
        StudyPortfolioFactsService,
        StudySpendingFactsService,
        StudyLogService
    ],
    exports: [StudyMaterialsApplication, StudySuggestionsApplication, StudySuggestionsService, StudyLibraryService, StudyFeedService]
})
export class StudyApplicationModule {}
