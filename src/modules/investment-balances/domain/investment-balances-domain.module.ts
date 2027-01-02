import { Module } from '@nestjs/common';
import { InvestmentBalancesRepositoryModule } from '../repositories/investment-balances-repository.module';
import { InvestmentBalancesDomain } from './investment-balances.domain';

@Module({
    imports: [InvestmentBalancesRepositoryModule],
    providers: [InvestmentBalancesDomain],
    exports: [InvestmentBalancesDomain]
})
export class InvestmentBalancesDomainModule {}
