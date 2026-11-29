import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { PortfolioApplicationModule } from '../../portfolio/application/portfolio-application.module';
import { NetWorthDomainModule } from '../domain/net-worth-domain.module';
import { NetWorthAccountExporter } from '../services/net-worth-account.exporter';
import { NetWorthAccountSpreadsheet } from '../services/net-worth-account.spreadsheet';
import { NetWorthHolderDepartureHandler } from '../services/net-worth-holder-departure.handler';
import { NetWorthReaderService } from '../services/net-worth-reader.service';
import { NetWorthApplication } from './net-worth.application';

@Module({
    imports: [ContextModule, NetWorthDomainModule, PortfolioApplicationModule, IdentityApplicationModule],
    providers: [
        NetWorthApplication,
        NetWorthReaderService,
        NetWorthAccountExporter,
        NetWorthAccountSpreadsheet,
        NetWorthHolderDepartureHandler
    ],
    exports: [NetWorthApplication, NetWorthReaderService]
})
export class NetWorthApplicationModule {}
