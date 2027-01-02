import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { SpendingCategoriesApplicationModule } from '../../spending-categories/application/spending-categories-application.module';
import { TransactionsApplicationModule } from '../../transactions/application/transactions-application.module';
import { SpendingSummaryDomainModule } from '../domain/spending-summary-domain.module';
import { MonthlySurplusService } from '../services/monthly-surplus.service';
import { MonthConfirmationsAccountExporter } from '../services/month-confirmations-account.exporter';
import { MonthlyPlansAccountExporter } from '../services/monthly-plans-account.exporter';
import { SpendingExpenseAverageService } from '../services/spending-expense-average.service';
import { SpendingSettingsAccountExporter } from '../services/spending-settings-account.exporter';
import { SpendingSettingsReaderService } from '../services/spending-settings-reader.service';
import { SpendingSettingsWriterService } from '../services/spending-settings-writer.service';
import { SpendingSummaryLogService } from '../services/spending-summary-log.service';
import { SpendingSummaryMetricsService } from '../services/spending-summary-metrics.service';
import { SpendingSummaryService } from '../services/spending-summary.service';
import { SpendingWeekSummarySource } from '../services/spending-week-summary.source';
import { SettingsApplication } from './settings.application';
import { SummaryApplication } from './summary.application';

@Module({
    imports: [
        SpendingSummaryDomainModule,
        TransactionsApplicationModule,
        SpendingCategoriesApplicationModule,
        IdentityApplicationModule,
        ContextModule,
        ObservabilityModule
    ],
    providers: [
        SummaryApplication,
        SettingsApplication,
        SpendingSummaryService,
        SpendingSettingsReaderService,
        SpendingSettingsWriterService,
        SpendingExpenseAverageService,
        SpendingSettingsAccountExporter,
        MonthConfirmationsAccountExporter,
        MonthlyPlansAccountExporter,
        MonthlySurplusService,
        SpendingSummaryLogService,
        SpendingSummaryMetricsService,
        SpendingWeekSummarySource
    ],
    exports: [
        SummaryApplication,
        SettingsApplication,
        SpendingSummaryService,
        SpendingSettingsReaderService,
        SpendingSettingsWriterService,
        SpendingExpenseAverageService
    ]
})
export class SpendingSummaryApplicationModule {}
