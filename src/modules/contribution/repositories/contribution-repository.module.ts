import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { PortfolioGroupTargetsRepository } from './portfolio-group-targets.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [PortfolioGroupTargetsRepository],
    exports: [PortfolioGroupTargetsRepository]
})
export class ContributionRepositoryModule {}
