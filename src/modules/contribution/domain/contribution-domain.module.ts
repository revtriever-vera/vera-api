import { Module } from '@nestjs/common';
import { ContributionRepositoryModule } from '../repositories/contribution-repository.module';
import { GroupContributionRegistrationsDomain } from './group-contribution-registrations.domain';
import { GroupTargetsDomain } from './group-targets.domain';

@Module({
    imports: [ContributionRepositoryModule],
    providers: [GroupTargetsDomain, GroupContributionRegistrationsDomain],
    exports: [GroupTargetsDomain, GroupContributionRegistrationsDomain]
})
export class ContributionDomainModule {}
