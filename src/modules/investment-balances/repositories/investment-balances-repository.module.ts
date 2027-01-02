import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { InvestmentBalanceChangesRepository } from './investment-balance-changes.repository';
import { InvestmentBalancesRepository } from './investment-balances.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [InvestmentBalancesRepository, InvestmentBalanceChangesRepository],
    exports: [InvestmentBalancesRepository, InvestmentBalanceChangesRepository]
})
export class InvestmentBalancesRepositoryModule {}
