import { Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { ClassSummary, Holding, isDeclared } from '../../portfolio/services/portfolio-snapshot.service';
import {
    byStop,
    incomesOf,
    manualFlowsOf,
    operationCountOf,
    PositionFlowSources,
    ratePairsOf,
    titleFlowsOf,
    tradeFlowsOf
} from '../domain/evolution-flows';
import { classIdsOf, evolutionPointsOf } from '../domain/evolution-series';
import { classResolverOf, maturedTitlesOf, monthStopsOf, todayStopOf } from '../domain/evolution-stops';
import { firstContributionOf } from '../domain/evolution-summary';
import {
    DatedLedgerEntry,
    EVOLUTION_LEDGER_FROM,
    EVOLUTION_POINT_KINDS,
    EVOLUTION_STATUSES,
    EvolutionFlow,
    EvolutionPoint,
    EvolutionStatus,
    EvolutionStop,
    FirstContribution,
    RateLookup,
    SeriesInput
} from '../domain/evolution.types';
import { HISTORY_REBUILD_IDLE, HistoryRebuildView } from '../domain/history-rebuild.types';
import { PortfolioHistoryRebuildDomain } from '../domain/portfolio-history-rebuild.domain';
import { PortfolioIncomeLedgerDomain } from '../domain/portfolio-income-ledger.domain';
import { PortfolioMonthlySnapshotDomain } from '../domain/portfolio-monthly-snapshot.domain';
import { MonthlySnapshotEntry } from '../domain/portfolio-watch.types';
import { EvolutionSourceData, EvolutionSourcePort, RateTable, rateKeyOf } from '../ports/evolution-source.port';

const POSITION_KIND: string = 'position';

export interface EvolutionLoaded {
    readonly data: EvolutionSourceData;
    readonly history: Map<string, MonthlySnapshotEntry[]>;
    readonly rebuild: HistoryRebuildView;
    readonly ledger: DatedLedgerEntry[];
}

export interface EvolutionSeries {
    readonly input: SeriesInput;
    readonly flows: readonly EvolutionFlow[];
    readonly sources: PositionFlowSources;
}

export interface EvolutionPreview {
    readonly status: EvolutionStatus;
    readonly baseCurrency: 'BRL' | 'USD';
    readonly firstContribution: FirstContribution | null;
    readonly operationCount: number;
}

export interface MonthlyInvestmentsTotal {
    readonly month: string;
    readonly totalMinor: number;
    readonly currency: string | null;
    readonly estimated: boolean;
}

export interface MonthlyInvestments {
    readonly empty: boolean;
    readonly months: readonly MonthlyInvestmentsTotal[];
}

function snapshotCurrencyOf(entries: readonly MonthlySnapshotEntry[]): string | null {
    const currencies: Set<string> = new Set<string>(entries.map((entry: MonthlySnapshotEntry): string => entry.currency));
    return currencies.size === 1 ? ([...currencies][0] ?? null) : null;
}

function monthlyTotalOf(point: EvolutionPoint, history: ReadonlyMap<string, readonly MonthlySnapshotEntry[]>): MonthlyInvestmentsTotal {
    const month: string = point.month ?? '';
    return {
        month,
        totalMinor: point.totalMinor,
        currency: snapshotCurrencyOf(history.get(month) ?? []),
        estimated: point.quality.estimatedShareBps > 0 || point.quality.missingCount > 0
    };
}

function currencyByAssetOf(holdings: readonly Holding[]): Map<string, string> {
    return new Map<string, string>(
        holdings
            .filter((holding: Holding): boolean => holding.kind === POSITION_KIND && holding.assetId !== null)
            .map((holding: Holding): [string, string] => [holding.assetId as string, holding.nativeCurrency])
    );
}

function stopsOf(
    loaded: EvolutionLoaded,
    today: string,
    knownClassIds: readonly string[]
): { stops: EvolutionStop[]; sources: PositionFlowSources } {
    const { overview } = loaded.data;
    const resolve: PositionFlowSources['resolve'] = classResolverOf(overview.holdings, new Set<string>(knownClassIds));
    const matured: ReturnType<typeof maturedTitlesOf> = maturedTitlesOf(overview.holdings, loaded.data.titles, overview.baseCurrency);
    const stops: EvolutionStop[] = [...monthStopsOf(loaded.history, resolve, matured), todayStopOf(overview.holdings, today)];
    const sources: PositionFlowSources = {
        baseCurrency: overview.baseCurrency,
        positions: loaded.data.positions,
        quantityOperations: loaded.data.quantityOperations,
        cashOperations: loaded.data.cashOperations,
        currencyByAsset: currencyByAssetOf(overview.holdings),
        resolve
    };
    return { stops, sources };
}

function flowsOf(loaded: EvolutionLoaded, sources: PositionFlowSources): EvolutionFlow[] {
    return [
        ...tradeFlowsOf(sources),
        ...manualFlowsOf(sources),
        ...titleFlowsOf(loaded.data.titles, sources.baseCurrency, sources.resolve)
    ];
}

function rateLookupOf(rates: RateTable): RateLookup {
    return (currency: string, date: string): string | null => rates.get(rateKeyOf(currency, date)) ?? null;
}

export function hasHoldings(data: EvolutionSourceData): boolean {
    return data.positions.length > 0 || data.titles.length > 0;
}

export function isEvolutionEmpty(loaded: EvolutionLoaded): boolean {
    return !hasHoldings(loaded.data) && loaded.history.size === 0;
}

export function evolutionBaseCurrencyOf(baseCurrency: string): 'BRL' | 'USD' {
    return baseCurrency === 'USD' ? 'USD' : 'BRL';
}

function previewStatusOf(loaded: EvolutionLoaded): EvolutionStatus {
    if (isEvolutionEmpty(loaded)) {
        return EVOLUTION_STATUSES.empty;
    }
    const pending: boolean = hasHoldings(loaded.data) && loaded.rebuild.status === HISTORY_REBUILD_IDLE;
    return pending || loaded.rebuild.building ? EVOLUTION_STATUSES.building : EVOLUTION_STATUSES.ready;
}

@Injectable()
export class PortfolioEvolutionReaderService {
    public constructor(
        private readonly source: EvolutionSourcePort,
        private readonly snapshots: PortfolioMonthlySnapshotDomain,
        private readonly rebuilds: PortfolioHistoryRebuildDomain,
        private readonly ledger: PortfolioIncomeLedgerDomain
    ) {}

    public async load(today: string): Promise<EvolutionLoaded> {
        const [data, history, rebuild, ledger]: [
            EvolutionSourceData,
            Map<string, MonthlySnapshotEntry[]>,
            HistoryRebuildView,
            DatedLedgerEntry[]
        ] = await Promise.all([
            this.source.load(),
            this.snapshots.history(),
            this.rebuilds.view(),
            this.ledger.datedPaidBetween(EVOLUTION_LEDGER_FROM, today)
        ]);
        const { baseCurrency, classes } = data.overview;
        const holdings: Holding[] = data.overview.holdings.filter((holding: Holding): boolean => !isDeclared(holding));
        return { data: { ...data, overview: { baseCurrency, classes, holdings } }, history, rebuild, ledger };
    }

    public async seriesOf(loaded: EvolutionLoaded, today: string): Promise<EvolutionSeries> {
        const knownClassIds: string[] = loaded.data.overview.classes.map((item: ClassSummary): string => item.classId);
        const { stops, sources } = stopsOf(loaded, today, knownClassIds);
        const flows: EvolutionFlow[] = flowsOf(loaded, sources);
        const flowsByStop: Map<number, EvolutionFlow[]> = byStop(stops, flows);
        const rates: RateTable = await this.source.rates(ratePairsOf(stops, flowsByStop, sources.baseCurrency));
        return {
            flows,
            sources,
            input: {
                baseCurrency: sources.baseCurrency,
                classIds: classIdsOf(knownClassIds, stops, flows),
                stops,
                flowsByStop,
                incomesByStop: byStop(stops, incomesOf(sources, loaded.ledger)),
                rateOf: rateLookupOf(rates)
            }
        };
    }

    public async monthlyTotals(today: string): Promise<MonthlyInvestments> {
        const loaded: EvolutionLoaded = await this.load(today);
        if (isEvolutionEmpty(loaded)) {
            return { empty: true, months: [] };
        }
        const { input } = await this.seriesOf(loaded, today);
        const months: MonthlyInvestmentsTotal[] = evolutionPointsOf(input)
            .filter((point: EvolutionPoint): boolean => point.kind === EVOLUTION_POINT_KINDS.month && point.month !== null)
            .map((point: EvolutionPoint): MonthlyInvestmentsTotal => monthlyTotalOf(point, loaded.history));
        return { empty: false, months };
    }

    public async preview(now: Date = new Date()): Promise<EvolutionPreview> {
        const today: string = DateUtil.todayInBrazil(now);
        const loaded: EvolutionLoaded = await this.load(today);
        const baseCurrency: 'BRL' | 'USD' = evolutionBaseCurrencyOf(loaded.data.overview.baseCurrency);
        if (isEvolutionEmpty(loaded)) {
            return { status: EVOLUTION_STATUSES.empty, baseCurrency, firstContribution: null, operationCount: 0 };
        }
        const { input, sources } = await this.seriesOf(loaded, today);
        return {
            status: previewStatusOf(loaded),
            baseCurrency,
            firstContribution: firstContributionOf(input.stops, input.flowsByStop, input.baseCurrency, input.rateOf),
            operationCount: operationCountOf(sources)
        };
    }
}
