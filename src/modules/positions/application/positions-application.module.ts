import { PositionsAssetsFact } from '../services/positions-assets.fact';
import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { ContextModule } from '../../../core/context/context.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { QueueModule } from '../../../core/queue/queue.module';
import { AllocationApplicationModule } from '../../allocation/application/allocation-application.module';
import { CatalogApplicationModule } from '../../catalog/application/catalog-application.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { MarketDataApplicationModule } from '../../market-data/application/market-data-application.module';
import { PositionsDomainModule } from '../domain/positions-domain.module';
import { PositionsHolderDepartureHandler } from '../services/holder-departure.handler';
import { HeldAssetsService } from '../services/held-assets.service';
import { InvestmentImportReaderService } from '../services/investment-import-reader.service';
import { PositionReaderService } from '../services/position-reader.service';
import { PositionHistoryService } from '../services/position-history.service';
import { InvestmentOperationsReaderService } from '../services/investment-operations-reader.service';
import { InvestmentOperationsAccountExporter } from '../services/investment-operations-account.exporter';
import { PositionOperationsService } from '../services/position-operations.service';
import { PositionsAccountExporter } from '../services/positions-account.exporter';
import { PositionsAccountPresence } from '../services/positions-account.presence';
import { PositionsSampleDataService } from '../services/positions-sample-data.service';
import { PositionsLogService } from '../services/positions-log.service';
import { PositionsHoldingsEventsService } from '../services/positions-holdings-events.service';
import { PositionsMetricsService } from '../services/positions-metrics.service';
import { ManualPriceReaderService } from '../services/manual-price-reader.service';
import { ManualPricesAccountExporter } from '../services/manual-prices-account.exporter';
import { ManualPricesLogService } from '../services/manual-prices-log.service';
import { ManualPriceWriterService } from '../services/manual-price-writer.service';
import { ManualPriceApplication } from './manual-price.application';
import { PositionApplication } from './position.application';
import { PositionBuyApplication } from './position-buy.application';

@Module({
    imports: [
        PositionsDomainModule,
        CatalogApplicationModule,
        AllocationApplicationModule,
        IdentityApplicationModule,
        MarketDataApplicationModule,
        ObservabilityModule,
        DiscoveryModule,
        QueueModule,
        ContextModule
    ],
    providers: [
        PositionsAssetsFact,
        PositionApplication,
        PositionBuyApplication,
        PositionsLogService,
        PositionsMetricsService,
        PositionReaderService,
        HeldAssetsService,
        PositionsAccountExporter,
        PositionsAccountPresence,
        InvestmentOperationsAccountExporter,
        InvestmentOperationsReaderService,
        PositionHistoryService,
        PositionOperationsService,
        InvestmentImportReaderService,
        PositionsSampleDataService,
        PositionsHolderDepartureHandler,
        ManualPriceApplication,
        ManualPriceReaderService,
        ManualPriceWriterService,
        ManualPricesAccountExporter,
        ManualPricesLogService,
        PositionsHoldingsEventsService
    ],
    exports: [
        PositionApplication,
        PositionBuyApplication,
        PositionReaderService,
        HeldAssetsService,
        PositionOperationsService,
        InvestmentImportReaderService,
        InvestmentOperationsReaderService,
        PositionHistoryService,
        ManualPriceApplication,
        ManualPriceReaderService,
        ManualPriceWriterService
    ]
})
export class PositionsApplicationModule {}
