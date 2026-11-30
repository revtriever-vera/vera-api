import { Injectable } from '@nestjs/common';
import { TesouroClose, TesouroCsvReaderService, TesouroMonthCloses } from '../../catalog/services/tesouro-csv-reader.service';
import { CLOSE_OUTCOMES, HISTORY_PERIODS, QUOTE_GROUPS, QUOTE_PROVIDER_IDS, QuoteGroup } from '../domain/market-data.types';
import { DatedPrice } from '../domain/period-closes';
import { CloseResult, HistoricalPriceSourcePort, HistoryRequest } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { MarketDataLogService } from '../services/market-data-log.service';
import { resultsOf, uniformResults } from './history-results';

function pricesOf(closes: ReadonlyMap<string, TesouroClose> | undefined): DatedPrice[] {
    return [...(closes?.values() ?? [])].map((close: TesouroClose): DatedPrice => ({
        date: close.baseDate,
        price: close.price,
        adjustedPrice: null
    }));
}

@Injectable()
export class TesouroHistoryDriver extends HistoricalPriceSourcePort {
    public readonly group: QuoteGroup = QUOTE_GROUPS.tesouro;

    public constructor(
        private readonly reader: TesouroCsvReaderService,
        private readonly logs: MarketDataLogService
    ) {
        super();
    }

    public available(): boolean {
        return true;
    }

    public async results(request: HistoryRequest): Promise<CloseResult[]> {
        let closes: TesouroMonthCloses;
        try {
            closes =
                request.period === HISTORY_PERIODS.week
                    ? await this.reader.readWeekCloses(request.now)
                    : await this.reader.readMonthCloses(request.now);
        } catch (error: unknown) {
            this.logs.historyFailed(QUOTE_GROUPS.tesouro, error);
            return uniformResults(request.assets, request.dates, CLOSE_OUTCOMES.transient);
        }
        return request.assets.flatMap((asset: ProviderAsset): CloseResult[] =>
            resultsOf(asset, pricesOf(closes.get(asset.externalId)), request, QUOTE_PROVIDER_IDS.tesouro)
        );
    }
}
