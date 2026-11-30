import { Inject, Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { decimalStringOf } from '../../../shared/utils/decimal.util';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { ExchangeRateDomain } from '../domain/exchange-rate.domain';
import { BASE_CURRENCY, CLOSE_OUTCOMES, HISTORY_PERIODS, QUOTE_GROUPS, RATE_LOOKBACK_DAYS, StoredRate } from '../domain/market-data.types';
import { ExchangeRatePort, FetchedRate } from '../ports/exchange-rate.port';
import { FULL_BUDGET_SHARE } from '../domain/period-closes';
import { CloseResult, HISTORICAL_PRICE_SOURCES, HistoricalClose, HistoricalPriceSourcePort } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { BUILTIN_SOURCE } from './exchange-rate-reader.service';
import { MarketDataLogService } from './market-data-log.service';
import { toProviderAsset } from './quote-collector.service';

export type { HistoricalClose };

export type HistoricalCloses = ReadonlyMap<string, ReadonlyMap<string, HistoricalClose>>;

export const RECENT_CLOSED_MONTHS: number = 3;

const MONTHS_PER_YEAR: number = 12;
const MONTH_LENGTH: number = 7;
const DAY_MS: number = 86_400_000;

interface GroupRequest {
    readonly assets: ProviderAsset[];
    readonly dates: Set<string>;
}

function monthIndexOf(month: string): number {
    return Number(month.slice(0, 4)) * MONTHS_PER_YEAR + Number(month.slice(5, MONTH_LENGTH)) - 1;
}

export function isRecentClosedMonth(date: string, now: Date): boolean {
    const distance: number = monthIndexOf(DateUtil.todayInBrazil(now)) - monthIndexOf(date);
    return distance >= 1 && distance <= RECENT_CLOSED_MONTHS;
}

function eligibleDates(asset: Asset, dates: readonly string[], now: Date): readonly string[] {
    if (asset.quotesProvider !== QUOTE_GROUPS.brapi) {
        return dates;
    }
    return dates.filter((date: string): boolean => isRecentClosedMonth(date, now));
}

@Injectable()
export class HistoricalPriceService {
    public constructor(
        @Inject(HISTORICAL_PRICE_SOURCES) private readonly sources: readonly HistoricalPriceSourcePort[],
        private readonly catalog: AssetCatalogService,
        private readonly rates: ExchangeRateDomain,
        private readonly ratePort: ExchangeRatePort,
        private readonly logs: MarketDataLogService
    ) {}

    public async closes(requests: ReadonlyMap<string, readonly string[]>, now: Date = new Date()): Promise<HistoricalCloses> {
        const assets: Asset[] = requests.size === 0 ? [] : await this.catalog.findManyByIds([...requests.keys()]);
        const groups: Map<string, GroupRequest> = this.groupsOf(assets, requests, now);
        const found: Map<string, Map<string, HistoricalClose>> = new Map<string, Map<string, HistoricalClose>>();
        for (const source of this.sources) {
            const request: GroupRequest | undefined = groups.get(source.group);
            if (request === undefined || request.dates.size === 0) {
                continue;
            }
            const closes: HistoricalClose[] = await this.read(source, request, now);
            closes.forEach((close: HistoricalClose): void => {
                const byDate: Map<string, HistoricalClose> = found.get(close.assetId) ?? new Map<string, HistoricalClose>();
                byDate.set(close.date, close);
                found.set(close.assetId, byDate);
            });
        }
        return found;
    }

    public async rateOn(currency: string, date: string): Promise<StoredRate | null> {
        if (currency === BASE_CURRENCY) {
            return { currency, brlPerUnit: '1', date, source: BUILTIN_SOURCE };
        }
        const stored: StoredRate | null = await this.rates.latestOnOrBefore(currency, date);
        if (stored !== null && Date.parse(date) - Date.parse(stored.date) <= RATE_LOOKBACK_DAYS * DAY_MS) {
            return { ...stored, brlPerUnit: decimalStringOf(stored.brlPerUnit) };
        }
        return this.fetchRate(currency, date);
    }

    private async fetchRate(currency: string, date: string): Promise<StoredRate | null> {
        try {
            const fetched: FetchedRate | null = await this.ratePort.fetch(currency, new Date(`${date}T15:00:00Z`));
            if (fetched === null) {
                return null;
            }
            await this.rates.save(fetched, new Date());
            return fetched;
        } catch (error: unknown) {
            this.logs.rateFailed(currency, error);
            return null;
        }
    }

    private groupsOf(assets: readonly Asset[], requests: ReadonlyMap<string, readonly string[]>, now: Date): Map<string, GroupRequest> {
        const groups: Map<string, GroupRequest> = new Map<string, GroupRequest>();
        for (const asset of assets) {
            const group: GroupRequest = groups.get(asset.quotesProvider) ?? { assets: [], dates: new Set<string>() };
            group.assets.push(toProviderAsset(asset));
            eligibleDates(asset, requests.get(asset.id) ?? [], now).forEach((date: string): Set<string> => group.dates.add(date));
            groups.set(asset.quotesProvider, group);
        }
        return groups;
    }

    private async read(source: HistoricalPriceSourcePort, request: GroupRequest, now: Date): Promise<HistoricalClose[]> {
        const dates: string[] = [...request.dates].sort((left: string, right: string): number => left.localeCompare(right));
        try {
            const results: CloseResult[] = await source.results({
                assets: request.assets,
                dates,
                period: HISTORY_PERIODS.month,
                now,
                budgetShare: FULL_BUDGET_SHARE
            });
            const closes: HistoricalClose[] = results.flatMap((result: CloseResult): HistoricalClose[] =>
                result.outcome === CLOSE_OUTCOMES.found && result.close !== null ? [result.close] : []
            );
            this.logs.historyRead(source.group, request.assets.length, dates.length, closes.length);
            return closes;
        } catch (error: unknown) {
            this.logs.historyFailed(source.group, error);
            return [];
        }
    }
}
