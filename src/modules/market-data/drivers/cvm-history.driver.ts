import { Injectable } from '@nestjs/common';
import { CvmDailyInformeReaderService, DailyQuote } from '../../catalog/services/cvm-daily-informe-reader.service';
import { QUOTE_GROUPS, QUOTE_PROVIDER_IDS, QuoteGroup } from '../domain/market-data.types';
import { HistoricalClose, HistoricalPriceSourcePort } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { MarketDataLogService } from '../services/market-data-log.service';
import { ProviderBudgetService } from '../services/provider-budget.service';

function informeMonthOf(date: string): string {
    return `${date.slice(0, 4)}${date.slice(5, 7)}`;
}

function closeOf(asset: ProviderAsset, found: DailyQuote | undefined, date: string): HistoricalClose[] {
    if (found === undefined || found.date > date) {
        return [];
    }
    return [{ assetId: asset.assetId, date, price: found.quota, currency: 'BRL', priceDate: found.date, source: QUOTE_PROVIDER_IDS.cvm }];
}

@Injectable()
export class CvmHistoryDriver extends HistoricalPriceSourcePort {
    public readonly group: QuoteGroup = QUOTE_GROUPS.cvm;

    public constructor(
        private readonly reader: CvmDailyInformeReaderService,
        private readonly budget: ProviderBudgetService,
        private readonly logs: MarketDataLogService
    ) {
        super();
    }

    public async closes(assets: readonly ProviderAsset[], dates: readonly string[], now: Date): Promise<HistoricalClose[]> {
        if (assets.length === 0 || dates.length === 0) {
            return [];
        }
        if (!(await this.budget.reserve(QUOTE_PROVIDER_IDS.cvm, dates.length, now))) {
            return [];
        }
        const keys: ReadonlySet<string> = new Set<string>(assets.map((asset: ProviderAsset): string => asset.externalId));
        const closes: HistoricalClose[] = [];
        for (const date of dates) {
            closes.push(...(await this.closesOn(assets, keys, date)));
        }
        return closes;
    }

    private async closesOn(assets: readonly ProviderAsset[], keys: ReadonlySet<string>, date: string): Promise<HistoricalClose[]> {
        try {
            const latest: ReadonlyMap<string, DailyQuote> = await this.reader.latestQuotes([informeMonthOf(date)], keys);
            return assets.flatMap((asset: ProviderAsset): HistoricalClose[] => closeOf(asset, latest.get(asset.externalId), date));
        } catch (error: unknown) {
            this.logs.fundHistoryFailed(informeMonthOf(date), error);
            return [];
        }
    }
}
