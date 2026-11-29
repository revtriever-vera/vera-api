import { Injectable } from '@nestjs/common';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { ManualPriceDomain } from '../domain/manual-price.domain';
import { ManualPrice } from '../domain/manual-prices.types';

export interface ManualPriceExport {
    readonly symbol: string | null;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly enteredPrice: string | null;
    readonly enteredCurrency: string | null;
    readonly exchangeRate: string | null;
    readonly exchangeRateDate: string | null;
    readonly updatedAt: string;
}

@Injectable()
export class ManualPricesAccountExporter extends AccountDataExporterPort {
    public readonly area: string = 'manual-prices';

    public constructor(
        private readonly prices: ManualPriceDomain,
        private readonly catalog: AssetCatalogService
    ) {
        super();
    }

    public async exportAll(): Promise<ManualPriceExport[]> {
        const prices: ManualPrice[] = await this.prices.listAll();
        const assets: Asset[] = await this.catalog.findManyByIds(prices.map((price: ManualPrice): string => price.assetId));
        const symbolById: ReadonlyMap<string, string> = new Map(assets.map((asset: Asset): [string, string] => [asset.id, asset.symbol]));
        return prices.map((price: ManualPrice): ManualPriceExport => ({
            symbol: symbolById.get(price.assetId) ?? null,
            price: price.price,
            currency: price.currency,
            priceDate: price.priceDate,
            enteredPrice: price.enteredPrice,
            enteredCurrency: price.enteredCurrency,
            exchangeRate: price.exchangeRate,
            exchangeRateDate: price.exchangeRateDate,
            updatedAt: price.updatedAt.toISOString()
        }));
    }
}
