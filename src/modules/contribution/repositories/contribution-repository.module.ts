import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { PortfolioGroupContributionsRepository } from './portfolio-group-contributions.repository';
import { PortfolioGroupTargetsRepository } from './portfolio-group-targets.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [PortfolioGroupTargetsRepository, PortfolioGroupContributionsRepository],
    exports: [PortfolioGroupTargetsRepository, PortfolioGroupContributionsRepository]
})
export class ContributionRepositoryModule {}
