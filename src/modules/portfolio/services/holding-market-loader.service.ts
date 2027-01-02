import { Injectable } from '@nestjs/common';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { IssuerDirectoryService } from '../../issuers/services/issuer-directory.service';
import { ExchangeRateReaderService, StoredRate } from '../../market-data/services/exchange-rate-reader.service';
import { QuoteReaderService, StoredQuote } from '../../market-data/services/quote-reader.service';
import { ManualPriceReaderService, StoredManualPrice } from '../../positions/services/manual-price-reader.service';
import { BrlSourceManualPrice, BrlSourceQuote } from '../domain/holding-groups.types';
import { PortfolioRate, USD_CURRENCY } from '../domain/portfolio.types';

export interface AssetPricing {
    readonly quotes: readonly BrlSourceQuote[];
    readonly manualPrices: readonly BrlSourceManualPrice[];
}

@Injectable()
export class HoldingMarketLoaderService {
    public constructor(
        private readonly catalog: AssetCatalogService,
        private readonly quotes: QuoteReaderService,
        private readonly manualPrices: ManualPriceReaderService,
        private readonly rates: ExchangeRateReaderService,
        private readonly issuers: IssuerDirectoryService
    ) {}

    public async findAsset(assetId: string): Promise<Asset | null> {
        return this.catalog.findById(assetId);
    }

    public async findAssets(assetIds: readonly string[]): Promise<Asset[]> {
        if (assetIds.length === 0) {
            return [];
        }
        return this.catalog.findManyByIds([...new Set<string>(assetIds)]);
    }

    public async loadPricing(assets: readonly Asset[], today: string): Promise<AssetPricing> {
        if (assets.length === 0) {
            return { quotes: [], manualPrices: [] };
        }
        const assetIds: string[] = assets.map((asset: Asset): string => asset.id);
        const [quotes, manualPrices]: [ReadonlyMap<string, StoredQuote>, readonly StoredManualPrice[]] = await Promise.all([
            this.quotes.getLatest(assetIds),
            this.manualPrices.pricesFor(assets, today)
        ]);
        return {
            quotes: [...quotes.values()].map((quote: StoredQuote): BrlSourceQuote => ({ ...quote })),
            manualPrices: manualPrices.map((manual: StoredManualPrice): BrlSourceManualPrice => ({ ...manual }))
        };
    }

    public async loadUsdRate(now: Date): Promise<PortfolioRate | null> {
        const rate: StoredRate | null = await this.rates.latest(USD_CURRENCY, now);
        return rate === null ? null : { brlPerUnit: rate.brlPerUnit, date: rate.date, source: rate.source };
    }

    public issuerNameOf(issuerId: string | null): string | null {
        return issuerId === null ? null : (this.issuers.resolve(issuerId)?.name ?? null);
    }
}
