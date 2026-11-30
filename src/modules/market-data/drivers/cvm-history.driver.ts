import { Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { CvmDailyInformeReaderService, DailyQuote } from '../../catalog/services/cvm-daily-informe-reader.service';
import {
    CLOSE_OUTCOMES,
    FundHistory,
    FundQuotePoint,
    HISTORY_PERIODS,
    QUOTE_GROUPS,
    QUOTE_PROVIDER_IDS,
    QuoteGroup
} from '../domain/market-data.types';
import { DatedPrice, periodStartOf } from '../domain/period-closes';
import { CloseResult, HistoricalPriceSourcePort, HistoryRequest } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { FundQuoteHistoryService } from '../services/fund-quote-history.service';
import { MarketDataLogService } from '../services/market-data-log.service';
import { ProviderBudgetService } from '../services/provider-budget.service';
import { resultsOf, uniformResults } from './history-results';

function informeMonthOf(date: string): string {
    return `${date.slice(0, 4)}${date.slice(5, 7)}`;
}

function monthResultOf(asset: ProviderAsset, found: DailyQuote | undefined, date: string): CloseResult {
    if (found === undefined || found.date > date) {
        return { assetId: asset.assetId, date, outcome: CLOSE_OUTCOMES.notYetAvailable, close: null };
    }
    return {
        assetId: asset.assetId,
        date,
        outcome: CLOSE_OUTCOMES.found,
        close: {
            assetId: asset.assetId,
            date,
            price: found.quota,
            adjustedPrice: null,
            currency: 'BRL',
            priceDate: found.date,
            source: QUOTE_PROVIDER_IDS.cvm
        }
    };
}

function pricesOf(points: readonly FundQuotePoint[]): DatedPrice[] {
    return points.map((point: FundQuotePoint): DatedPrice => ({ date: point.date, price: point.quota, adjustedPrice: null }));
}

@Injectable()
export class CvmHistoryDriver extends HistoricalPriceSourcePort {
    public readonly group: QuoteGroup = QUOTE_GROUPS.cvm;

    public constructor(
        private readonly reader: CvmDailyInformeReaderService,
        private readonly funds: FundQuoteHistoryService,
        private readonly budget: ProviderBudgetService,
        private readonly logs: MarketDataLogService
    ) {
        super();
    }

    public available(): boolean {
        return true;
    }

    public async results(request: HistoryRequest): Promise<CloseResult[]> {
        if (request.assets.length === 0 || request.dates.length === 0) {
            return [];
        }
        return request.period === HISTORY_PERIODS.week ? this.weekResults(request) : this.monthResults(request);
    }

    private async weekResults(request: HistoryRequest): Promise<CloseResult[]> {
        const ordered: string[] = [...request.dates].sort((left: string, right: string): number => left.localeCompare(right));
        const from: string = periodStartOf(HISTORY_PERIODS.week, ordered[0] ?? '');
        const asOf: string = DateUtil.todayInBrazil(request.now);
        const results: CloseResult[] = [];
        for (const asset of request.assets) {
            const history: FundHistory = await this.funds.history(
                { assetId: asset.assetId, seriesKey: asset.externalId },
                from,
                asOf,
                request.now
            );
            results.push(...this.fundResults(asset, history, request));
        }
        return results;
    }

    private fundResults(asset: ProviderAsset, history: FundHistory, request: HistoryRequest): CloseResult[] {
        const resolved: CloseResult[] = resultsOf(asset, pricesOf(history.points), request, QUOTE_PROVIDER_IDS.cvm);
        if (history.complete) {
            return resolved;
        }
        const shortfall: CloseResult['outcome'] = history.deferred ? CLOSE_OUTCOMES.deferred : CLOSE_OUTCOMES.transient;
        return resolved.map((result: CloseResult): CloseResult =>
            result.outcome === CLOSE_OUTCOMES.found ? result : { ...result, outcome: shortfall }
        );
    }

    private async monthResults(request: HistoryRequest): Promise<CloseResult[]> {
        if (!(await this.budget.reserve(QUOTE_PROVIDER_IDS.cvm, request.dates.length, request.now))) {
            return uniformResults(request.assets, request.dates, CLOSE_OUTCOMES.deferred);
        }
        const keys: ReadonlySet<string> = new Set<string>(request.assets.map((asset: ProviderAsset): string => asset.externalId));
        const results: CloseResult[] = [];
        for (const date of request.dates) {
            results.push(...(await this.monthResultsOn(request.assets, keys, date)));
        }
        return results;
    }

    private async monthResultsOn(assets: readonly ProviderAsset[], keys: ReadonlySet<string>, date: string): Promise<CloseResult[]> {
        try {
            const latest: ReadonlyMap<string, DailyQuote> = await this.reader.latestQuotes([informeMonthOf(date)], keys);
            return assets.map((asset: ProviderAsset): CloseResult => monthResultOf(asset, latest.get(asset.externalId), date));
        } catch (error: unknown) {
            this.logs.fundHistoryFailed(informeMonthOf(date), error);
            return uniformResults(assets, [date], CLOSE_OUTCOMES.transient);
        }
    }
}
