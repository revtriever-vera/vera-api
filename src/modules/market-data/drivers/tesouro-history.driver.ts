import { Injectable } from '@nestjs/common';
import { TesouroClose, TesouroCsvReaderService, TesouroMonthCloses } from '../../catalog/services/tesouro-csv-reader.service';
import { QUOTE_GROUPS, QUOTE_PROVIDER_IDS, QuoteGroup } from '../domain/market-data.types';
import { HistoricalClose, HistoricalPriceSourcePort } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';

const MONTH_LENGTH: number = 7;

@Injectable()
export class TesouroHistoryDriver extends HistoricalPriceSourcePort {
    public readonly group: QuoteGroup = QUOTE_GROUPS.tesouro;

    public constructor(private readonly reader: TesouroCsvReaderService) {
        super();
    }

    public async closes(assets: readonly ProviderAsset[], dates: readonly string[], now: Date): Promise<HistoricalClose[]> {
        const closes: TesouroMonthCloses = await this.reader.readMonthCloses(now);
        return assets.flatMap((asset: ProviderAsset): HistoricalClose[] => {
            const months: ReadonlyMap<string, TesouroClose> | undefined = closes.get(asset.externalId);
            return months === undefined ? [] : dates.flatMap((date: string): HistoricalClose[] => closeOn(asset, months, date));
        });
    }
}

function closeOn(asset: ProviderAsset, months: ReadonlyMap<string, TesouroClose>, date: string): HistoricalClose[] {
    const close: TesouroClose | undefined = months.get(date.slice(0, MONTH_LENGTH));
    if (close === undefined || close.baseDate > date) {
        return [];
    }
    return [
        { assetId: asset.assetId, date, price: close.price, currency: 'BRL', priceDate: close.baseDate, source: QUOTE_PROVIDER_IDS.tesouro }
    ];
}
