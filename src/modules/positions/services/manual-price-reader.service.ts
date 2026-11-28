import { Injectable } from '@nestjs/common';
import { ManualPriceDomain } from '../domain/manual-price.domain';
import { isManualPriceStale } from '../domain/manual-price-staleness';
import { ManualPrice, StoredManualPrice } from '../domain/manual-prices.types';

export type { StoredManualPrice };

export interface ManualPriceSubject {
    readonly id: string;
    readonly market: string;
}

@Injectable()
export class ManualPriceReaderService {
    public constructor(private readonly prices: ManualPriceDomain) {}

    public async pricesFor(assets: readonly ManualPriceSubject[], today: string): Promise<readonly StoredManualPrice[]> {
        const marketById: ReadonlyMap<string, string> = new Map<string, string>(
            assets.map((asset: ManualPriceSubject): [string, string] => [asset.id, asset.market])
        );
        const stored: ManualPrice[] = await this.prices.findByAssetIds([...marketById.keys()]);
        return stored.map((price: ManualPrice): StoredManualPrice => ({
            assetId: price.assetId,
            price: price.price,
            currency: price.currency,
            priceDate: price.priceDate,
            stale: isManualPriceStale(price.priceDate, marketById.get(price.assetId) ?? '', today)
        }));
    }
}
