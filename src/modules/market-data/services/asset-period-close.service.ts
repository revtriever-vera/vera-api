import { Inject, Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { AssetPeriodCloseDomain } from '../domain/asset-period-close.domain';
import { ExchangeRateDomain } from '../domain/exchange-rate.domain';
import { TransientHistoryError } from '../domain/market-data.errors';
import {
    BASE_CURRENCY,
    CLOSE_OUTCOMES,
    CloseOutcome,
    HISTORY_PERIODS,
    PeriodCloseWrite,
    QUOTE_GROUPS,
    QUOTE_PROVIDER_IDS,
    RATE_LOOKBACK_DAYS,
    StoredPeriodClose,
    StoredRate
} from '../domain/market-data.types';
import { closedWeekEnds, PERIOD_CLOSE_RETENTION_DAYS, shiftDays, WEEKLY_BUDGET_SHARE } from '../domain/period-closes';
import { CloseResult, HISTORICAL_PRICE_SOURCES, HistoricalClose, HistoricalPriceSourcePort } from '../ports/historical-price-source.port';
import { ProviderAsset } from '../ports/quote-provider.port';
import { HistoricalPriceService } from './historical-price.service';
import { MarketDataLogService } from './market-data-log.service';
import { ProviderBudgetService } from './provider-budget.service';
import { toProviderAsset } from './quote-collector.service';

export type { StoredPeriodClose };

export { TransientHistoryError };

export interface PeriodClosePair {
    readonly assetId: string;
    readonly periodEnd: string;
}

export interface PeriodCloseView {
    readonly stored: readonly StoredPeriodClose[];
    readonly missing: readonly PeriodClosePair[];
    readonly freeHistory: ReadonlySet<string>;
}

export type EnsureSummary = Readonly<Record<CloseOutcome, number>>;

interface SourcePlan {
    readonly source: HistoricalPriceSourcePort;
    readonly assets: ProviderAsset[];
    readonly dates: Set<string>;
}

function pairKeyOf(assetId: string, periodEnd: string): string {
    return `${assetId}|${periodEnd}`;
}

function emptySummary(): Record<CloseOutcome, number> {
    return { found: 0, not_yet_available: 0, never_available: 0, transient: 0, deferred: 0 };
}

function foundWriteOf(result: CloseResult, close: HistoricalClose): PeriodCloseWrite {
    return {
        assetId: result.assetId,
        periodKind: HISTORY_PERIODS.week,
        periodEnd: result.date,
        price: close.price,
        adjustedPrice: close.adjustedPrice,
        currency: close.currency,
        priceDate: close.priceDate,
        source: close.source,
        missed: false
    };
}

function writeOf(result: CloseResult, currency: string, source: string): PeriodCloseWrite[] {
    if (result.outcome === CLOSE_OUTCOMES.found && result.close !== null) {
        return [foundWriteOf(result, result.close)];
    }
    if (result.outcome !== CLOSE_OUTCOMES.neverAvailable) {
        return [];
    }
    return [
        {
            assetId: result.assetId,
            periodKind: HISTORY_PERIODS.week,
            periodEnd: result.date,
            price: null,
            adjustedPrice: null,
            currency,
            priceDate: null,
            source,
            missed: true
        }
    ];
}

function rateOnOrBefore(rates: readonly StoredRate[], date: string): StoredRate | null {
    const floor: string = shiftDays(date, -RATE_LOOKBACK_DAYS);
    let found: StoredRate | null = null;
    for (const rate of rates) {
        if (rate.date <= date && rate.date >= floor) {
            found = rate;
        }
    }
    return found;
}

@Injectable()
export class AssetPeriodCloseService {
    private readonly byGroup: ReadonlyMap<string, HistoricalPriceSourcePort>;

    public constructor(
        @Inject(HISTORICAL_PRICE_SOURCES) sources: readonly HistoricalPriceSourcePort[],
        private readonly catalog: AssetCatalogService,
        private readonly closes: AssetPeriodCloseDomain,
        private readonly rates: ExchangeRateDomain,
        private readonly prices: HistoricalPriceService,
        private readonly budget: ProviderBudgetService,
        private readonly logs: MarketDataLogService
    ) {
        this.byGroup = new Map<string, HistoricalPriceSourcePort>(
            sources
                .filter((source: HistoricalPriceSourcePort): boolean => source.available())
                .map((source: HistoricalPriceSourcePort): [string, HistoricalPriceSourcePort] => [source.group, source])
        );
    }

    public closedWeekEnds(count: number, now: Date = new Date()): string[] {
        return closedWeekEnds(count, now);
    }

    public async view(assetIds: readonly string[], dates: readonly string[], now: Date = new Date()): Promise<PeriodCloseView> {
        const assets: Asset[] = assetIds.length === 0 ? [] : await this.catalog.findManyByIds([...assetIds]);
        const stored: StoredPeriodClose[] = await this.closes.stored(assetIds, HISTORY_PERIODS.week, dates);
        const fetchable: Asset[] = await this.fetchableNow(assets, now);
        const freeHistory: Set<string> = new Set<string>(
            assets.filter((asset: Asset): boolean => this.sourceOf(asset) !== null).map((asset: Asset): string => asset.id)
        );
        return { stored, missing: this.missingPairs(fetchable, stored, dates), freeHistory };
    }

    public async ensure(
        assetIds: readonly string[],
        dates: readonly string[],
        rateCurrencies: readonly string[],
        now: Date = new Date()
    ): Promise<EnsureSummary> {
        const assets: Asset[] = assetIds.length === 0 ? [] : await this.catalog.findManyByIds([...assetIds]);
        const stored: StoredPeriodClose[] = await this.closes.stored(assetIds, HISTORY_PERIODS.week, dates);
        const missing: PeriodClosePair[] = this.missingPairs(assets, stored, dates);
        const summary: Record<CloseOutcome, number> = emptySummary();
        for (const plan of this.plansOf(assets, missing)) {
            await this.fetchAndRecord(plan, missing, summary, now);
        }
        await this.ensureRates(rateCurrencies, dates);
        this.logs.periodClosesEnsured({ assets: assets.length, pairs: missing.length, ...summary });
        if (summary.transient > 0) {
            throw new TransientHistoryError(summary.transient);
        }
        return summary;
    }

    public async storedRates(currency: string, dates: readonly string[]): Promise<ReadonlyMap<string, string>> {
        const ordered: string[] = [...dates].sort((left: string, right: string): number => left.localeCompare(right));
        const first: string | undefined = ordered[0];
        const last: string | undefined = ordered.at(-1);
        if (currency === BASE_CURRENCY || first === undefined || last === undefined) {
            return new Map<string, string>(ordered.map((date: string): [string, string] => [date, '1']));
        }
        const rows: StoredRate[] = await this.rates.between(currency, shiftDays(first, -RATE_LOOKBACK_DAYS), last);
        return new Map<string, string>(
            ordered.flatMap((date: string): [string, string][] => {
                const rate: StoredRate | null = rateOnOrBefore(rows, date);
                return rate === null ? [] : [[date, rate.brlPerUnit]];
            })
        );
    }

    public async pruneOld(now: Date = new Date()): Promise<void> {
        const rows: number = await this.closes.pruneBefore(shiftDays(DateUtil.todayInBrazil(now), -PERIOD_CLOSE_RETENTION_DAYS));
        this.logs.periodClosesPruned(rows);
    }

    private sourceOf(asset: Asset): HistoricalPriceSourcePort | null {
        return this.byGroup.get(asset.quotesProvider) ?? null;
    }

    private async fetchableNow(assets: readonly Asset[], now: Date): Promise<Asset[]> {
        const withSource: Asset[] = assets.filter((asset: Asset): boolean => this.sourceOf(asset) !== null);
        if (!withSource.some((asset: Asset): boolean => asset.quotesProvider === QUOTE_GROUPS.brapi)) {
            return withSource;
        }
        if (await this.budget.hasRoom(QUOTE_PROVIDER_IDS.brapi, WEEKLY_BUDGET_SHARE, now)) {
            return withSource;
        }
        return withSource.filter((asset: Asset): boolean => asset.quotesProvider !== QUOTE_GROUPS.brapi);
    }

    private missingPairs(assets: readonly Asset[], stored: readonly StoredPeriodClose[], dates: readonly string[]): PeriodClosePair[] {
        const known: Set<string> = new Set<string>(stored.map((row: StoredPeriodClose): string => pairKeyOf(row.assetId, row.periodEnd)));
        return assets
            .filter((asset: Asset): boolean => this.sourceOf(asset) !== null)
            .flatMap((asset: Asset): PeriodClosePair[] =>
                dates.flatMap((date: string): PeriodClosePair[] =>
                    known.has(pairKeyOf(asset.id, date)) ? [] : [{ assetId: asset.id, periodEnd: date }]
                )
            );
    }

    private plansOf(assets: readonly Asset[], missing: readonly PeriodClosePair[]): SourcePlan[] {
        const byAsset: Map<string, Asset> = new Map<string, Asset>(assets.map((asset: Asset): [string, Asset] => [asset.id, asset]));
        const plans: Map<string, SourcePlan> = new Map<string, SourcePlan>();
        const planned: Set<string> = new Set<string>();
        for (const pair of missing) {
            const asset: Asset | undefined = byAsset.get(pair.assetId);
            const source: HistoricalPriceSourcePort | null = asset === undefined ? null : this.sourceOf(asset);
            if (asset === undefined || source === null) {
                continue;
            }
            const plan: SourcePlan = plans.get(source.group) ?? { source, assets: [], dates: new Set<string>() };
            if (!planned.has(asset.id)) {
                plan.assets.push(toProviderAsset(asset));
                planned.add(asset.id);
            }
            plan.dates.add(pair.periodEnd);
            plans.set(source.group, plan);
        }
        return [...plans.values()];
    }

    private async fetchAndRecord(
        plan: SourcePlan,
        missing: readonly PeriodClosePair[],
        summary: Record<CloseOutcome, number>,
        now: Date
    ): Promise<void> {
        const wanted: Set<string> = new Set<string>(
            missing.map((pair: PeriodClosePair): string => pairKeyOf(pair.assetId, pair.periodEnd))
        );
        const results: CloseResult[] = await plan.source.results({
            assets: plan.assets,
            dates: [...plan.dates].sort((left: string, right: string): number => left.localeCompare(right)),
            period: HISTORY_PERIODS.week,
            now,
            budgetShare: WEEKLY_BUDGET_SHARE
        });
        const relevant: CloseResult[] = results.filter((result: CloseResult): boolean =>
            wanted.has(pairKeyOf(result.assetId, result.date))
        );
        relevant.forEach((result: CloseResult): void => {
            summary[result.outcome] += 1;
        });
        await this.closes.record(this.writesOf(plan, relevant), now);
    }

    private writesOf(plan: SourcePlan, results: readonly CloseResult[]): PeriodCloseWrite[] {
        const currencyOf: Map<string, string> = new Map<string, string>(
            plan.assets.map((asset: ProviderAsset): [string, string] => [asset.assetId, asset.currency])
        );
        return results.flatMap((result: CloseResult): PeriodCloseWrite[] =>
            writeOf(result, currencyOf.get(result.assetId) ?? BASE_CURRENCY, plan.source.group)
        );
    }

    private async ensureRates(currencies: readonly string[], dates: readonly string[]): Promise<void> {
        const pairs: [string, string][] = [...new Set<string>(currencies)]
            .filter((currency: string): boolean => currency !== BASE_CURRENCY)
            .flatMap((currency: string): [string, string][] => dates.map((date: string): [string, string] => [currency, date]));
        for (const [currency, date] of pairs) {
            await this.prices.rateOn(currency, date);
        }
    }
}
