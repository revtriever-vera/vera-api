import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { AiAssistantApplicationModule } from '../../ai-assistant/application/ai-assistant-application.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { MarketDataApplicationModule } from '../../market-data/application/market-data-application.module';
import { PortfolioApplicationModule } from '../../portfolio/application/portfolio-application.module';
import { PortfolioWatchApplicationModule } from '../../portfolio-watch/application/portfolio-watch-application.module';
import { RecurringApplicationModule } from '../../recurring/application/recurring-application.module';
import { NetWorthDomainModule } from '../domain/net-worth-domain.module';
import { NetWorthAccountExporter } from '../services/net-worth-account.exporter';
import { NetWorthAccountPresence } from '../services/net-worth-account.presence';
import { NetWorthAccountSpreadsheet } from '../services/net-worth-account.spreadsheet';
import { NetWorthHolderDepartureHandler } from '../services/net-worth-holder-departure.handler';
import { NetWorthOverviewTool } from '../services/net-worth-overview.tool';
import { NetWorthReaderService } from '../services/net-worth-reader.service';
import { NetWorthApplication } from './net-worth.application';

@Module({
    imports: [
        ContextModule,
        NetWorthDomainModule,
        PortfolioApplicationModule,
        PortfolioWatchApplicationModule,
        MarketDataApplicationModule,
        IdentityApplicationModule,
        AiAssistantApplicationModule,
        RecurringApplicationModule
    ],
    providers: [
        NetWorthApplication,
        NetWorthReaderService,
        NetWorthAccountExporter,
        NetWorthAccountPresence,
        NetWorthAccountSpreadsheet,
        NetWorthHolderDepartureHandler,
        NetWorthOverviewTool
    ],
    exports: [NetWorthApplication, NetWorthReaderService]
})
export class NetWorthApplicationModule {}
