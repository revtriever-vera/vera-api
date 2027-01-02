import { Module, Type } from '@nestjs/common';
import { ConfigModule, ConfigType } from '@nestjs/config';
import { DiscoveryModule } from '@nestjs/core';
import { DatabaseModule } from '../../../core/database/database.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { QueueModule } from '../../../core/queue/queue.module';
import { UsageModule } from '../../../core/usage/usage.module';
import { CatalogApplicationModule } from '../../catalog/application/catalog-application.module';
import { marketDataConfig } from '../config/market-data.config';
import { MarketDataDomainModule } from '../domain/market-data-domain.module';
import { QUOTE_GROUPS, QuoteGroup, QuoteProviderId } from '../domain/market-data.types';
import { AlphaVantageQuoteDriver } from '../drivers/alphavantage-quote.driver';
import { BcbPtaxDriver } from '../drivers/bcb-ptax.driver';
import { BrapiHistoryDriver } from '../drivers/brapi-history.driver';
import { BrapiQuoteDriver } from '../drivers/brapi-quote.driver';
import { CvmHistoryDriver } from '../drivers/cvm-history.driver';
import { MockHistoryDriver } from '../drivers/mock-history.driver';
import { TesouroHistoryDriver } from '../drivers/tesouro-history.driver';
import { CvmQuoteDriver } from '../drivers/cvm-quote.driver';
import { CoinGeckoQuoteDriver } from '../drivers/coingecko-quote.driver';
import { EmptyHeldAssetsDriver } from '../drivers/empty-held-assets.driver';
import { FinnhubQuoteDriver } from '../drivers/finnhub-quote.driver';
import { BrapiIndexDriver } from '../drivers/brapi-index.driver';
import { MercadoBitcoinQuoteDriver } from '../drivers/mercadobitcoin-quote.driver';
import { MockExchangeRateDriver } from '../drivers/mock-exchange-rate.driver';
import { MockIndexDriver } from '../drivers/mock-index.driver';
import { TesouroQuoteDriver } from '../drivers/tesouro-quote.driver';
import { TwelveDataQuoteDriver } from '../drivers/twelvedata-quote.driver';
import { ExchangeRatePort } from '../ports/exchange-rate.port';
import { HISTORICAL_PRICE_SOURCES, HistoricalPriceSourcePort } from '../ports/historical-price-source.port';
import { MarketIndexSourcePort } from '../ports/market-index-source.port';
import { QUOTE_PROVIDERS, QuoteProviderPort } from '../ports/quote-provider.port';
import { AssetPeriodCloseService } from '../services/asset-period-close.service';
import { ExchangeRateReaderService } from '../services/exchange-rate-reader.service';
import { FundQuoteHistoryService } from '../services/fund-quote-history.service';
import { HeldAssetsService } from '../services/held-assets.service';
import { HistoricalPriceService } from '../services/historical-price.service';
import { MarketDataLogService } from '../services/market-data-log.service';
import { MarketDataPruneService } from '../services/market-data-prune.service';
import { MarketDataMetricsService } from '../services/market-data-metrics.service';
import { MarketIndexReaderService } from '../services/market-index-reader.service';
import { MarketIndexSyncService } from '../services/market-index-sync.service';
import { PtaxUsdRateAdapter } from '../services/ptax-usd-rate.adapter';
import { ProviderBudgetService } from '../services/provider-budget.service';
import { ProviderCallLockService } from '../services/provider-call-lock.service';
import { ProviderHttpService } from '../services/provider-http.service';
import { QuoteCollectorService } from '../services/quote-collector.service';
import { QuoteProviderRegistryService, selectQuoteProviders } from '../services/quote-provider-registry.service';
import { QuoteReaderService } from '../services/quote-reader.service';
import { QuoteReadApplication } from './quote-read.application';
import { QuotesChunkApplication } from './quotes-chunk.application';
import { QuotesSweepApplication } from './quotes-sweep.application';
import { ReferenceDataApplication } from './reference-data.application';

const LIVE_QUOTE_DRIVERS: Type<QuoteProviderPort>[] = [
    BrapiQuoteDriver,
    FinnhubQuoteDriver,
    TwelveDataQuoteDriver,
    AlphaVantageQuoteDriver,
    CoinGeckoQuoteDriver,
    MercadoBitcoinQuoteDriver,
    TesouroQuoteDriver,
    CvmQuoteDriver
];

@Module({
    imports: [
        ConfigModule.forFeature(marketDataConfig),
        MarketDataDomainModule,
        CatalogApplicationModule,
        DatabaseModule,
        QueueModule,
        ObservabilityModule,
        DiscoveryModule,
        UsageModule
    ],
    providers: [
        QuoteReadApplication,
        QuotesChunkApplication,
        QuotesSweepApplication,
        ReferenceDataApplication,
        QuoteReaderService,
        ExchangeRateReaderService,
        FundQuoteHistoryService,
        MarketIndexReaderService,
        MarketIndexSyncService,
        PtaxUsdRateAdapter,
        ProviderBudgetService,
        QuoteProviderRegistryService,
        QuoteCollectorService,
        HeldAssetsService,
        ProviderHttpService,
        MarketDataLogService,
        MarketDataMetricsService,
        MarketDataPruneService,
        EmptyHeldAssetsDriver,
        BrapiQuoteDriver,
        FinnhubQuoteDriver,
        TwelveDataQuoteDriver,
        AlphaVantageQuoteDriver,
        CoinGeckoQuoteDriver,
        MercadoBitcoinQuoteDriver,
        TesouroQuoteDriver,
        CvmQuoteDriver,
        BcbPtaxDriver,
        MockExchangeRateDriver,
        BrapiIndexDriver,
        MockIndexDriver,
        TesouroHistoryDriver,
        CvmHistoryDriver,
        BrapiHistoryDriver,
        HistoricalPriceService,
        AssetPeriodCloseService,
        ProviderCallLockService,
        {
            provide: HISTORICAL_PRICE_SOURCES,
            inject: [marketDataConfig.KEY, BrapiHistoryDriver, TesouroHistoryDriver, CvmHistoryDriver],
            useFactory: (
                config: ConfigType<typeof marketDataConfig>,
                brapi: BrapiHistoryDriver,
                tesouro: TesouroHistoryDriver,
                cvm: CvmHistoryDriver
            ): HistoricalPriceSourcePort[] =>
                config.DRIVER === 'mock'
                    ? [QUOTE_GROUPS.brapi, QUOTE_GROUPS.tesouro, QUOTE_GROUPS.cvm].map(
                          (group: QuoteGroup): HistoricalPriceSourcePort => new MockHistoryDriver(group)
                      )
                    : [brapi, tesouro, cvm]
        },
        {
            provide: QUOTE_PROVIDERS,
            inject: [marketDataConfig.KEY, ...LIVE_QUOTE_DRIVERS],
            useFactory: (config: ConfigType<typeof marketDataConfig>, ...drivers: QuoteProviderPort[]): QuoteProviderPort[] =>
                selectQuoteProviders(
                    config,
                    Object.fromEntries(
                        drivers.map((driver: QuoteProviderPort): [QuoteProviderId, QuoteProviderPort] => [driver.provider, driver])
                    ) as Record<QuoteProviderId, QuoteProviderPort>
                )
        },
        {
            provide: ExchangeRatePort,
            inject: [marketDataConfig.KEY, BcbPtaxDriver, MockExchangeRateDriver],
            useFactory: (
                config: ConfigType<typeof marketDataConfig>,
                live: BcbPtaxDriver,
                mock: MockExchangeRateDriver
            ): ExchangeRatePort => (config.DRIVER === 'mock' ? mock : live)
        },
        {
            provide: MarketIndexSourcePort,
            inject: [marketDataConfig.KEY, BrapiIndexDriver, MockIndexDriver],
            useFactory: (
                config: ConfigType<typeof marketDataConfig>,
                live: BrapiIndexDriver,
                mock: MockIndexDriver
            ): MarketIndexSourcePort => (config.DRIVER === 'mock' ? mock : live)
        }
    ],
    exports: [
        QuoteReadApplication,
        QuotesChunkApplication,
        QuotesSweepApplication,
        ReferenceDataApplication,
        QuoteReaderService,
        ExchangeRateReaderService,
        FundQuoteHistoryService,
        MarketIndexReaderService,
        ProviderBudgetService,
        HeldAssetsService,
        HistoricalPriceService,
        AssetPeriodCloseService,
        ProviderHttpService
    ]
})
export class MarketDataApplicationModule {}
