import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { MonthConfirmationsRepository } from './month-confirmations.repository';
import { MonthlyPlansRepository } from './monthly-plans.repository';
import { SpendingSettingsRepository } from './spending-settings.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [SpendingSettingsRepository, MonthConfirmationsRepository, MonthlyPlansRepository],
    exports: [SpendingSettingsRepository, MonthConfirmationsRepository, MonthlyPlansRepository]
})
export class SpendingSummaryRepositoryModule {}
