import { Module } from '@nestjs/common';
import { MarketDataRepositoryModule } from '../repositories/market-data-repository.module';
import { AssetPeriodCloseDomain } from './asset-period-close.domain';
import { AssetQuoteDomain } from './asset-quote.domain';
import { ExchangeRateDomain } from './exchange-rate.domain';
import { FundCoverageDomain } from './fund-coverage.domain';
import { FundQuotePointDomain } from './fund-quote-point.domain';
import { MarketIndexDomain } from './market-index.domain';
import { ProviderUsageDomain } from './provider-usage.domain';
import { QuoteFetchFailureDomain } from './quote-fetch-failure.domain';

@Module({
    imports: [MarketDataRepositoryModule],
    providers: [
        AssetPeriodCloseDomain,
        AssetQuoteDomain,
        ExchangeRateDomain,
        FundCoverageDomain,
        FundQuotePointDomain,
        MarketIndexDomain,
        QuoteFetchFailureDomain,
        ProviderUsageDomain
    ],
    exports: [
        AssetPeriodCloseDomain,
        AssetQuoteDomain,
        ExchangeRateDomain,
        FundCoverageDomain,
        FundQuotePointDomain,
        MarketIndexDomain,
        QuoteFetchFailureDomain,
        ProviderUsageDomain
    ]
})
export class MarketDataDomainModule {}
