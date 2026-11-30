import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { AssetPeriodClosesRepository } from './asset-period-closes.repository';
import { AssetQuotesRepository } from './asset-quotes.repository';
import { ExchangeRatesRepository } from './exchange-rates.repository';
import { FundQuoteCoverageRepository } from './fund-quote-coverage.repository';
import { FundQuotePointsRepository } from './fund-quote-points.repository';
import { MarketIndexPointsRepository } from './market-index-points.repository';
import { ProviderUsageRepository } from './provider-usage.repository';
import { QuoteFetchFailuresRepository } from './quote-fetch-failures.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [
        AssetPeriodClosesRepository,
        AssetQuotesRepository,
        ExchangeRatesRepository,
        FundQuoteCoverageRepository,
        FundQuotePointsRepository,
        MarketIndexPointsRepository,
        QuoteFetchFailuresRepository,
        ProviderUsageRepository
    ],
    exports: [
        AssetPeriodClosesRepository,
        AssetQuotesRepository,
        ExchangeRatesRepository,
        FundQuoteCoverageRepository,
        FundQuotePointsRepository,
        MarketIndexPointsRepository,
        QuoteFetchFailuresRepository,
        ProviderUsageRepository
    ]
})
export class MarketDataRepositoryModule {}
