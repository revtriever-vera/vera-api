import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DateUtil } from '../../../shared/utils/date.util';
import { ClassSummary, Holding, PortfolioSnapshot } from '../../portfolio/services/portfolio-snapshot.service';
import { byStop, incomesOf, manualFlowsOf, PositionFlowSources, ratePairsOf, titleFlowsOf, tradeFlowsOf } from '../domain/evolution-flows';
import { classIdsOf, evolutionPointsOf } from '../domain/evolution-series';
import { classResolverOf, maturedTitlesOf, monthStopsOf, todayStopOf } from '../domain/evolution-stops';
import { firstContributionOf, periodOf, rankingOf, windowOf } from '../domain/evolution-summary';
import {
    DatedLedgerEntry,
    EVOLUTION_LEDGER_FROM,
    EVOLUTION_STATUSES,
    EvolutionFlow,
    EvolutionPoint,
    EvolutionStatus,
    EvolutionStop,
    MonthWindow,
    RateLookup,
    SeriesInput
} from '../domain/evolution.types';
import { HISTORY_REBUILD_IDLE, HistoryRebuildView } from '../domain/history-rebuild.types';
import { monthOf } from '../domain/monthly-snapshot-entries';
import { PortfolioHistoryRebuildDomain } from '../domain/portfolio-history-rebuild.domain';
import { PortfolioIncomeLedgerDomain } from '../domain/portfolio-income-ledger.domain';
import { PortfolioMonthlySnapshotDomain } from '../domain/portfolio-monthly-snapshot.domain';
import { MonthlySnapshotEntry } from '../domain/portfolio-watch.types';
import { EvolutionSourceData, EvolutionSourcePort, RateTable, rateKeyOf } from '../ports/evolution-source.port';
import { PortfolioWatchLogService } from '../services/portfolio-watch-log.service';
import { PortfolioWatchPublisherService } from '../services/portfolio-watch-publisher.service';
import { EvolutionQuery, EvolutionResponse } from '../validation/portfolio-evolution.schemas';

const POSITION_KIND: string = 'position';

interface Loaded {
    readonly data: EvolutionSourceData;
    readonly history: Map<string, MonthlySnapshotEntry[]>;
    readonly rebuild: HistoryRebuildView;
    readonly ledger: DatedLedgerEntry[];
}

interface Series {
    readonly input: SeriesInput;
    readonly flows: readonly EvolutionFlow[];
}

function currencyByAssetOf(holdings: readonly Holding[]): Map<string, string> {
    return new Map<string, string>(
        holdings
            .filter((holding: Holding): boolean => holding.kind === POSITION_KIND && holding.assetId !== null)
            .map((holding: Holding): [string, string] => [holding.assetId as string, holding.nativeCurrency])
    );
}

function classesOf(overview: PortfolioSnapshot): EvolutionResponse['classes'] {
    return overview.classes.map((item: ClassSummary) => ({
        classId: item.classId,
        systemKey: item.systemKey,
        name: item.name,
        displayName: item.displayName,
        colorKey: item.colorKey,
        sortOrder: item.sortOrder
    }));
}

function baseCurrencyOf(overview: PortfolioSnapshot): EvolutionResponse['baseCurrency'] {
    return overview.baseCurrency === 'USD' ? 'USD' : 'BRL';
}

function stopsOf(
    loaded: Loaded,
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

function hasHoldings(data: EvolutionSourceData): boolean {
    return data.positions.length > 0 || data.titles.length > 0;
}

function isEmpty(loaded: Loaded): boolean {
    return !hasHoldings(loaded.data) && loaded.history.size === 0;
}

function statusOf(loaded: Loaded, requested: boolean): EvolutionStatus {
    return requested || loaded.rebuild.building ? EVOLUTION_STATUSES.building : EVOLUTION_STATUSES.ready;
}

function flowsOf(loaded: Loaded, sources: PositionFlowSources): EvolutionFlow[] {
    return [
        ...tradeFlowsOf(sources),
        ...manualFlowsOf(sources),
        ...titleFlowsOf(loaded.data.titles, sources.baseCurrency, sources.resolve)
    ];
}

function rateLookupOf(rates: RateTable): RateLookup {
    return (currency: string, date: string): string | null => rates.get(rateKeyOf(currency, date)) ?? null;
}

function emptyOf(overview: PortfolioSnapshot): EvolutionResponse {
    return {
        baseCurrency: baseCurrencyOf(overview),
        status: EVOLUTION_STATUSES.empty,
        classes: classesOf(overview),
        points: [],
        period: null,
        ranking: [],
        firstContribution: null
    };
}

function responseOf(loaded: Loaded, series: Series, status: EvolutionStatus, window: MonthWindow): EvolutionResponse {
    const { input } = series;
    const points: EvolutionPoint[] = windowOf(evolutionPointsOf(input), window);
    return {
        baseCurrency: baseCurrencyOf(loaded.data.overview),
        status,
        classes: classesOf(loaded.data.overview),
        points,
        period: periodOf(points),
        ranking: rankingOf(points),
        firstContribution: firstContributionOf(input.stops, input.flowsByStop, input.baseCurrency, input.rateOf)
    };
}

@Injectable()
export class PortfolioEvolutionApplication {
    public constructor(
        private readonly source: EvolutionSourcePort,
        private readonly snapshots: PortfolioMonthlySnapshotDomain,
        private readonly rebuilds: PortfolioHistoryRebuildDomain,
        private readonly ledger: PortfolioIncomeLedgerDomain,
        private readonly publisher: PortfolioWatchPublisherService,
        private readonly context: AppContext,
        private readonly logs: PortfolioWatchLogService
    ) {}

    public async read(query: EvolutionQuery, now: Date = new Date()): Promise<EvolutionResponse> {
        const startedAt: number = performance.now();
        const today: string = DateUtil.todayInBrazil(now);
        const loaded: Loaded = await this.load(today);
        if (isEmpty(loaded)) {
            return this.finish(emptyOf(loaded.data.overview), { months: 0, flows: 0, rebuildRequested: false, startedAt });
        }
        const requested: boolean = await this.requestIfIdle(loaded, now);
        const series: Series = await this.seriesOf(loaded, today);
        const window: MonthWindow = { from: query.from ?? null, to: query.to ?? null, currentMonth: monthOf(today) };
        const response: EvolutionResponse = responseOf(loaded, series, statusOf(loaded, requested), window);
        return this.finish(response, { months: loaded.history.size, flows: series.flows.length, rebuildRequested: requested, startedAt });
    }

    private async load(today: string): Promise<Loaded> {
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
        return { data, history, rebuild, ledger };
    }

    private async seriesOf(loaded: Loaded, today: string): Promise<Series> {
        const knownClassIds: string[] = loaded.data.overview.classes.map((item: ClassSummary): string => item.classId);
        const { stops, sources } = stopsOf(loaded, today, knownClassIds);
        const flows: EvolutionFlow[] = flowsOf(loaded, sources);
        const flowsByStop: Map<number, EvolutionFlow[]> = byStop(stops, flows);
        const rates: RateTable = await this.source.rates(ratePairsOf(stops, flowsByStop, sources.baseCurrency));
        return {
            flows,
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

    private async requestIfIdle(loaded: Loaded, now: Date): Promise<boolean> {
        const companyId: string | undefined = this.context.get().companyId;
        if (!hasHoldings(loaded.data) || loaded.rebuild.status !== HISTORY_REBUILD_IDLE || companyId === undefined) {
            return false;
        }
        await this.publisher.requestHistoryRebuild(companyId);
        await this.rebuilds.markQueued(now);
        this.logs.historyQueued();
        return true;
    }

    private finish(
        response: EvolutionResponse,
        run: { months: number; flows: number; rebuildRequested: boolean; startedAt: number }
    ): EvolutionResponse {
        this.logs.evolutionRead({
            status: response.status,
            points: response.points.length,
            months: run.months,
            flows: run.flows,
            rebuildRequested: run.rebuildRequested,
            durationMs: Math.round(performance.now() - run.startedAt)
        });
        return response;
    }
}
