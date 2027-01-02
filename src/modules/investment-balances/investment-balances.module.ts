import { Module } from '@nestjs/common';
import { InvestmentBalancesHttpModule } from './access/http/investment-balances-http.module';

@Module({ imports: [InvestmentBalancesHttpModule] })
export class InvestmentBalancesModule {}
