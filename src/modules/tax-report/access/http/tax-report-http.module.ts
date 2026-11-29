import { Module } from '@nestjs/common';
import { ContextModule } from '../../../../core/context/context.module';
import { IdentityApplicationModule } from '../../../identity/application/identity-application.module';
import { TaxReportApplicationModule } from '../../application/tax-report-application.module';
import { TaxReportController } from './tax-report.controller';

@Module({
    imports: [TaxReportApplicationModule, IdentityApplicationModule, ContextModule],
    controllers: [TaxReportController]
})
export class TaxReportHttpModule {}
