import { Module } from '@nestjs/common';
import { ContributionRepositoryModule } from '../repositories/contribution-repository.module';
import { GroupTargetsDomain } from './group-targets.domain';

@Module({
    imports: [ContributionRepositoryModule],
    providers: [GroupTargetsDomain],
    exports: [GroupTargetsDomain]
})
export class ContributionDomainModule {}
