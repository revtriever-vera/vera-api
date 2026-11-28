import { Injectable } from '@nestjs/common';
import { MOCK_SOURCE, QuoteGroup } from '../domain/market-data.types';
import { HistoricalClose, HistoricalPriceSourcePort } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { mockPriceOf } from './mock-quote.driver';

@Injectable()
export class MockHistoryDriver extends HistoricalPriceSourcePort {
    public constructor(public readonly group: QuoteGroup) {
        super();
    }

    public closes(assets: readonly ProviderAsset[], dates: readonly string[]): Promise<HistoricalClose[]> {
        return Promise.resolve(
            assets.flatMap((asset: ProviderAsset): HistoricalClose[] =>
                dates.map((date: string): HistoricalClose => ({
                    assetId: asset.assetId,
                    date,
                    price: mockPriceOf(asset),
                    currency: asset.currency,
                    priceDate: date,
                    source: MOCK_SOURCE
                }))
            )
        );
    }
}
