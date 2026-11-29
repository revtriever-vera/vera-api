import { AllocationTargetsFact } from '../services/allocation-targets.fact';
import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { AllocationDomainModule } from '../domain/allocation-domain.module';
import { AllocationAccountExporter } from '../services/allocation-account.exporter';
import { AllocationAccountSpreadsheet } from '../services/allocation-account.spreadsheet';
import { AllocationLogService } from '../services/allocation-log.service';
import { AllocationMetricsService } from '../services/allocation-metrics.service';
import { AllocationTargetSummary } from '../services/allocation-target.summary';
import { ClassAssignmentService } from '../services/class-assignment.service';
import { ClassDisplayNameService } from '../services/class-display-name.service';
import { ClassReaderService } from '../services/class-reader.service';
import { ClassResolverService } from '../services/class-resolver.service';
import { MonthlyContributionService } from '../services/monthly-contribution.service';
import { PortfolioSettingsReaderService } from '../services/portfolio-settings-reader.service';
import { AssetClassApplication } from './asset-class.application';
import { ClassAssignmentApplication } from './class-assignment.application';
import { ClassTargetsApplication } from './class-targets.application';
import { PortfolioSettingsApplication } from './portfolio-settings.application';

@Module({
    imports: [AllocationDomainModule, ContextModule, ObservabilityModule],
    providers: [
        AllocationTargetsFact,
        AssetClassApplication,
        ClassAssignmentApplication,
        ClassTargetsApplication,
        PortfolioSettingsApplication,
        AllocationLogService,
        AllocationMetricsService,
        AllocationAccountExporter,
        AllocationAccountSpreadsheet,
        AllocationTargetSummary,
        ClassAssignmentService,
        ClassResolverService,
        ClassReaderService,
        ClassDisplayNameService,
        MonthlyContributionService,
        PortfolioSettingsReaderService
    ],
    exports: [
        AssetClassApplication,
        ClassAssignmentApplication,
        ClassTargetsApplication,
        PortfolioSettingsApplication,
        ClassAssignmentService,
        ClassResolverService,
        ClassReaderService,
        ClassDisplayNameService,
        MonthlyContributionService,
        PortfolioSettingsReaderService
    ]
})
export class AllocationApplicationModule {}
