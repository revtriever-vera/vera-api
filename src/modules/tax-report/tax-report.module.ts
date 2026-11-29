import { Module } from '@nestjs/common';
import { TaxReportHttpModule } from './access/http/tax-report-http.module';

@Module({
    imports: [TaxReportHttpModule]
})
export class TaxReportModule {}
