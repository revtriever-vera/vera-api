import { Module } from '@nestjs/common';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { CatalogApplicationModule } from '../../catalog/application/catalog-application.module';
import { FixedIncomeServicesModule } from '../../fixed-income/services/fixed-income-services.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { IssuersServicesModule } from '../../issuers/services/issuers-services.module';
import { PortfolioEventsApplicationModule } from '../../portfolio-events/application/portfolio-events-application.module';
import { PositionsApplicationModule } from '../../positions/application/positions-application.module';
import { ModulesTaxReportFactsDriver } from '../drivers/modules-tax-report-facts.driver';
import { SystemClockDriver } from '../drivers/system-clock.driver';
import { TaxReportClockPort } from '../ports/tax-report-clock.port';
import { TaxReportFactsPort } from '../ports/tax-report-facts.port';
import { TaxReportLogService } from '../services/tax-report-log.service';
import { TaxReportApplication } from './tax-report.application';

@Module({
    imports: [
        PositionsApplicationModule,
        CatalogApplicationModule,
        IdentityApplicationModule,
        PortfolioEventsApplicationModule,
        FixedIncomeServicesModule,
        IssuersServicesModule,
        ObservabilityModule
    ],
    providers: [
        TaxReportApplication,
        TaxReportLogService,
        { provide: TaxReportClockPort, useClass: SystemClockDriver },
        { provide: TaxReportFactsPort, useClass: ModulesTaxReportFactsDriver }
    ],
    exports: [TaxReportApplication]
})
export class TaxReportApplicationModule {}
