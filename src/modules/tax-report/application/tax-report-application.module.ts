import { Module } from '@nestjs/common';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { CatalogApplicationModule } from '../../catalog/application/catalog-application.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { PositionsApplicationModule } from '../../positions/application/positions-application.module';
import { SystemClockDriver } from '../drivers/system-clock.driver';
import { TaxReportClockPort } from '../ports/tax-report-clock.port';
import { TaxReportLogService } from '../services/tax-report-log.service';
import { TaxReportApplication } from './tax-report.application';

@Module({
    imports: [PositionsApplicationModule, CatalogApplicationModule, IdentityApplicationModule, ObservabilityModule],
    providers: [TaxReportApplication, TaxReportLogService, { provide: TaxReportClockPort, useClass: SystemClockDriver }],
    exports: [TaxReportApplication]
})
export class TaxReportApplicationModule {}
