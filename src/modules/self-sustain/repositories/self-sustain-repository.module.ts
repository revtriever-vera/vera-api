import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { SustainCoverageMonthsRepository } from './sustain-coverage-months.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [SustainCoverageMonthsRepository],
    exports: [SustainCoverageMonthsRepository]
})
export class SelfSustainRepositoryModule {}
