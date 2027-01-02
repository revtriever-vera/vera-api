import { Module } from '@nestjs/common';
import { SpendingSummaryRepositoryModule } from '../repositories/spending-summary-repository.module';
import { MonthConfirmationDomain } from './month-confirmation.domain';
import { SpendingSettingsDomain } from './spending-settings.domain';

@Module({
    imports: [SpendingSummaryRepositoryModule],
    providers: [SpendingSettingsDomain, MonthConfirmationDomain],
    exports: [SpendingSettingsDomain, MonthConfirmationDomain]
})
export class SpendingSummaryDomainModule {}
