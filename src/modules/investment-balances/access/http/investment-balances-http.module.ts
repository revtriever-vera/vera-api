import { Module } from '@nestjs/common';
import { ContextModule } from '../../../../core/context/context.module';
import { IdentityApplicationModule } from '../../../identity/application/identity-application.module';
import { InvestmentBalancesApplicationModule } from '../../application/investment-balances-application.module';
import { InvestmentBalancesController } from './investment-balances.controller';

@Module({
    imports: [InvestmentBalancesApplicationModule, IdentityApplicationModule, ContextModule],
    controllers: [InvestmentBalancesController]
})
export class InvestmentBalancesHttpModule {}
