import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { PortfolioApplicationModule } from '../../portfolio/application/portfolio-application.module';
import { InvestmentBalancesDomainModule } from '../domain/investment-balances-domain.module';
import { InvestmentBalancesAccountExporter } from '../services/investment-balances-account.exporter';
import { InvestmentBalancesAccountPresence } from '../services/investment-balances-account.presence';
import { InvestmentBalancesAccountSpreadsheet } from '../services/investment-balances-account.spreadsheet';
import { InvestmentBalancesPositionRetired } from '../services/investment-balances-position.retired';
import { InvestmentBalancesTitleRetired } from '../services/investment-balances-title.retired';
import { InvestmentBalancesService } from '../services/investment-balances.service';
import { InvestmentBalancesApplication } from './investment-balances.application';

@Module({
    imports: [InvestmentBalancesDomainModule, IdentityApplicationModule, PortfolioApplicationModule, ContextModule],
    providers: [
        InvestmentBalancesApplication,
        InvestmentBalancesService,
        InvestmentBalancesAccountExporter,
        InvestmentBalancesAccountPresence,
        InvestmentBalancesAccountSpreadsheet,
        InvestmentBalancesPositionRetired,
        InvestmentBalancesTitleRetired
    ],
    exports: [InvestmentBalancesApplication, InvestmentBalancesService]
})
export class InvestmentBalancesApplicationModule {}
