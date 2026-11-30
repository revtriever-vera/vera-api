import { Module } from '@nestjs/common';
import { SelfSustainRepositoryModule } from '../repositories/self-sustain-repository.module';
import { SustainCoverageMonthDomain } from './sustain-coverage-month.domain';

@Module({
    imports: [SelfSustainRepositoryModule],
    providers: [SustainCoverageMonthDomain],
    exports: [SustainCoverageMonthDomain]
})
export class SelfSustainDomainModule {}
