import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { AllocationApplicationModule } from '../../allocation/application/allocation-application.module';
import { GoalsApplicationModule } from '../../goals/application/goals-application.module';
import { InvestmentBalancesApplicationModule } from '../../investment-balances/application/investment-balances-application.module';
import { PortfolioApplicationModule } from '../../portfolio/application/portfolio-application.module';
import { UnifiedPortfolioApplicationModule } from '../../unified-portfolio/application/unified-portfolio-application.module';
import { ContributionDomainModule } from '../domain/contribution-domain.module';
import { ContributionLogService } from '../services/contribution-log.service';
import { ContributionMetricsService } from '../services/contribution-metrics.service';
import { ContributionPlannerService } from '../services/contribution-planner.service';
import { GroupContributionsAccountExporter } from '../services/group-contributions-account.exporter';
import { GroupTargetsAccountExporter } from '../services/group-targets-account.exporter';
import { GroupTargetsAccountPresence } from '../services/group-targets-account.presence';
import { GroupTargetsAccountSpreadsheet } from '../services/group-targets-account.spreadsheet';
import { GroupTargetsService } from '../services/group-targets.service';
import { ContributionSuggestionApplication } from './contribution-suggestion.application';
import { GroupContributionApplication } from './group-contribution.application';
import { GroupTargetsApplication } from './group-targets.application';

@Module({
    imports: [
        ContributionDomainModule,
        ContextModule,
        ObservabilityModule,
        PortfolioApplicationModule,
        GoalsApplicationModule,
        UnifiedPortfolioApplicationModule,
        InvestmentBalancesApplicationModule,
        AllocationApplicationModule
    ],
    providers: [
        ContributionSuggestionApplication,
        GroupTargetsApplication,
        GroupContributionApplication,
        ContributionPlannerService,
        ContributionLogService,
        ContributionMetricsService,
        GroupTargetsService,
        GroupContributionsAccountExporter,
        GroupTargetsAccountExporter,
        GroupTargetsAccountSpreadsheet,
        GroupTargetsAccountPresence
    ],
    exports: [
        ContributionSuggestionApplication,
        GroupTargetsApplication,
        GroupContributionApplication,
        ContributionPlannerService,
        GroupTargetsService
    ]
})
export class ContributionApplicationModule {}
