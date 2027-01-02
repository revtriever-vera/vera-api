import { Module } from '@nestjs/common';
import { InvestmentBalancesApplicationModule } from '../../investment-balances/application/investment-balances-application.module';
import { IssuersServicesModule } from '../../issuers/services/issuers-services.module';
import { PortfolioApplicationModule } from '../../portfolio/application/portfolio-application.module';
import { UnifiedPortfolioService } from '../services/unified-portfolio.service';
import { UnifiedPortfolioApplication } from './unified-portfolio.application';

@Module({
    imports: [IssuersServicesModule, PortfolioApplicationModule, InvestmentBalancesApplicationModule],
    providers: [UnifiedPortfolioApplication, UnifiedPortfolioService],
    exports: [UnifiedPortfolioApplication, UnifiedPortfolioService]
})
export class UnifiedPortfolioApplicationModule {}
