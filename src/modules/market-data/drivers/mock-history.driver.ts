import { Injectable } from '@nestjs/common';
import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { CLOSE_OUTCOMES, HISTORY_PERIODS, HistoryPeriod, MOCK_SOURCE, QuoteGroup } from '../domain/market-data.types';
import { CloseResult, HistoricalPriceSourcePort, HistoryRequest } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { mockPriceOf } from './mock-quote.driver';

const DAY_MS: number = 86_400_000;
const WAVE_DAYS: number = 9;
const WAVE_AMPLITUDE: number = 0.04;
const PRICE_DECIMALS: number = 4;

export function mockHistoricalPriceOf(asset: ProviderAsset, date: string, period: HistoryPeriod): string {
    const base: string = mockPriceOf(asset);
    if (period !== HISTORY_PERIODS.week) {
        return base;
    }
    const epochDay: number = Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
    return DecimalUtil.of(base)
        .times(1 + WAVE_AMPLITUDE * Math.sin(epochDay / WAVE_DAYS))
        .toFixed(PRICE_DECIMALS);
}

@Injectable()
export class MockHistoryDriver extends HistoricalPriceSourcePort {
    public constructor(public readonly group: QuoteGroup) {
        super();
    }

    public available(): boolean {
        return true;
    }

    public results(request: HistoryRequest): Promise<CloseResult[]> {
        return Promise.resolve(
            request.assets.flatMap((asset: ProviderAsset): CloseResult[] =>
                request.dates.map((date: string): CloseResult => ({
                    assetId: asset.assetId,
                    date,
                    outcome: CLOSE_OUTCOMES.found,
                    close: {
                        assetId: asset.assetId,
                        date,
                        price: mockHistoricalPriceOf(asset, date, request.period),
                        adjustedPrice: null,
                        currency: asset.currency,
                        priceDate: date,
                        source: MOCK_SOURCE
                    }
                }))
            )
        );
    }
}
