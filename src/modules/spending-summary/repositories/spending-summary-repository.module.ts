import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { MonthConfirmationsRepository } from './month-confirmations.repository';
import { SpendingSettingsRepository } from './spending-settings.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [SpendingSettingsRepository, MonthConfirmationsRepository],
    exports: [SpendingSettingsRepository, MonthConfirmationsRepository]
})
export class SpendingSummaryRepositoryModule {}
