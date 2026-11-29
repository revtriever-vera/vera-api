import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DateUtil } from '../../../shared/utils/date.util';
import { ClassSummary, PortfolioSnapshot } from '../../portfolio/services/portfolio-snapshot.service';
import { evolutionPointsOf } from '../domain/evolution-series';
import { firstContributionOf, periodOf, rankingOf, windowOf } from '../domain/evolution-summary';
import { EVOLUTION_STATUSES, EvolutionPoint, EvolutionStatus, MonthWindow } from '../domain/evolution.types';
import { HISTORY_REBUILD_IDLE } from '../domain/history-rebuild.types';
import { monthOf } from '../domain/monthly-snapshot-entries';
import { PortfolioHistoryRebuildDomain } from '../domain/portfolio-history-rebuild.domain';
import {
    EvolutionLoaded,
    EvolutionSeries,
    evolutionBaseCurrencyOf,
    hasHoldings,
    isEvolutionEmpty,
    PortfolioEvolutionReaderService
} from '../services/portfolio-evolution-reader.service';
import { PortfolioWatchLogService } from '../services/portfolio-watch-log.service';
import { PortfolioWatchPublisherService } from '../services/portfolio-watch-publisher.service';
import { EvolutionQuery, EvolutionResponse } from '../validation/portfolio-evolution.schemas';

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

function statusOf(loaded: EvolutionLoaded, requested: boolean): EvolutionStatus {
    return requested || loaded.rebuild.building ? EVOLUTION_STATUSES.building : EVOLUTION_STATUSES.ready;
}

function emptyOf(overview: PortfolioSnapshot): EvolutionResponse {
    return {
        baseCurrency: evolutionBaseCurrencyOf(overview.baseCurrency),
        status: EVOLUTION_STATUSES.empty,
        classes: classesOf(overview),
        points: [],
        period: null,
        ranking: [],
        firstContribution: null
    };
}

function responseOf(loaded: EvolutionLoaded, series: EvolutionSeries, status: EvolutionStatus, window: MonthWindow): EvolutionResponse {
    const { input } = series;
    const points: EvolutionPoint[] = windowOf(evolutionPointsOf(input), window);
    return {
        baseCurrency: evolutionBaseCurrencyOf(loaded.data.overview.baseCurrency),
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
        private readonly reader: PortfolioEvolutionReaderService,
        private readonly rebuilds: PortfolioHistoryRebuildDomain,
        private readonly publisher: PortfolioWatchPublisherService,
        private readonly context: AppContext,
        private readonly logs: PortfolioWatchLogService
    ) {}

    public async read(query: EvolutionQuery, now: Date = new Date()): Promise<EvolutionResponse> {
        const startedAt: number = performance.now();
        const today: string = DateUtil.todayInBrazil(now);
        const loaded: EvolutionLoaded = await this.reader.load(today);
        if (isEvolutionEmpty(loaded)) {
            return this.finish(emptyOf(loaded.data.overview), { months: 0, flows: 0, rebuildRequested: false, startedAt });
        }
        const requested: boolean = await this.requestIfIdle(loaded, now);
        const series: EvolutionSeries = await this.reader.seriesOf(loaded, today);
        const window: MonthWindow = { from: query.from ?? null, to: query.to ?? null, currentMonth: monthOf(today) };
        const response: EvolutionResponse = responseOf(loaded, series, statusOf(loaded, requested), window);
        return this.finish(response, { months: loaded.history.size, flows: series.flows.length, rebuildRequested: requested, startedAt });
    }

    private async requestIfIdle(loaded: EvolutionLoaded, now: Date): Promise<boolean> {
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
