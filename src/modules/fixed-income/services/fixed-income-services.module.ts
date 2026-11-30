import { Module } from '@nestjs/common';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { FixedIncomeDomainModule } from '../domain/fixed-income-domain.module';
import { FixedIncomeAccountExporter } from './fixed-income-account.exporter';
import { FixedIncomeHolderDepartureHandler } from './holder-departure.handler';
import { FixedIncomeCompaniesService } from './fixed-income-companies.service';
import { FixedIncomeCurveFactorService } from './fixed-income-curve-factor.service';
import { FixedIncomeLogService } from './fixed-income-log.service';
import { FixedIncomeMetricsService } from './fixed-income-metrics.service';
import { FixedIncomeTitleReaderService } from './fixed-income-title-reader.service';
import { IndexSeriesReaderService } from './index-series-reader.service';
import { FixedIncomeValuationService } from './fixed-income-valuation.service';

@Module({
    imports: [FixedIncomeDomainModule, ObservabilityModule],
    providers: [
        FixedIncomeAccountExporter,
        FixedIncomeCompaniesService,
        FixedIncomeCurveFactorService,
        FixedIncomeHolderDepartureHandler,
        FixedIncomeLogService,
        FixedIncomeMetricsService,
        FixedIncomeTitleReaderService,
        FixedIncomeValuationService,
        IndexSeriesReaderService
    ],
    exports: [
        FixedIncomeCompaniesService,
        FixedIncomeCurveFactorService,
        FixedIncomeLogService,
        FixedIncomeMetricsService,
        FixedIncomeTitleReaderService,
        FixedIncomeValuationService,
        IndexSeriesReaderService
    ]
})
export class FixedIncomeServicesModule {}
