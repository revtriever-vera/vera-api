import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { DateUtil } from '../../../shared/utils/date.util';
import { closingDateOf, historyEntriesOf, historyMonthsOf } from '../domain/history-entries';
import {
    assetHistoriesOf,
    firstHistoryDateOf,
    foreignCurrenciesOf,
    priceBookOf,
    priceRequestsOf,
    titleInputsOf
} from '../domain/history-inputs';
import { AssetHistory, HistoryInput } from '../domain/history-rebuild.types';
import { monthOf } from '../domain/monthly-snapshot-entries';
import { PortfolioHistoryRebuildDomain } from '../domain/portfolio-history-rebuild.domain';
import { PortfolioMonthlySnapshotDomain } from '../domain/portfolio-monthly-snapshot.domain';
import { MonthlySnapshotEntry, PRICE_QUALITIES } from '../domain/portfolio-watch.types';
import { HistorySourceData, HistorySourcePort } from '../ports/history-source.port';
import { HistorySummary, PortfolioWatchLogService } from '../services/portfolio-watch-log.service';
import { PortfolioWatchMetricsService } from '../services/portfolio-watch-metrics.service';
import { PortfolioWatchPublisherService } from '../services/portfolio-watch-publisher.service';

type QualityCounts = Pick<HistorySummary, 'estimated' | 'missing' | 'notClosing'>;

interface Run {
    readonly startedAt: Date;
    readonly followUp: boolean;
    readonly titles: number;
}

function countsOf(rows: readonly MonthlySnapshotEntry[]): QualityCounts {
    return {
        estimated: rows.filter((row: MonthlySnapshotEntry): boolean => row.priceQuality === PRICE_QUALITIES.estimated).length,
        missing: rows.filter((row: MonthlySnapshotEntry): boolean => row.priceQuality === PRICE_QUALITIES.missing).length,
        notClosing: rows.filter((row: MonthlySnapshotEntry): boolean => row.notClosing).length
    };
}

function notClosingByAsset(rows: readonly MonthlySnapshotEntry[]): Map<string, number> {
    const counts: Map<string, number> = new Map<string, number>();
    for (const row of rows) {
        if (row.notClosing) {
            counts.set(row.assetId, (counts.get(row.assetId) ?? 0) + 1);
        }
    }
    return counts;
}

@Injectable()
export class PortfolioHistoryRebuildApplication {
    public constructor(
        private readonly source: HistorySourcePort,
        private readonly snapshots: PortfolioMonthlySnapshotDomain,
        private readonly rebuilds: PortfolioHistoryRebuildDomain,
        private readonly publisher: PortfolioWatchPublisherService,
        private readonly logs: PortfolioWatchLogService,
        private readonly metrics: PortfolioWatchMetricsService
    ) {}

    @AsCompany()
    public async schedule(companyId: string): Promise<void> {
        await this.rebuilds.markQueued(new Date());
        await this.publisher.requestHistoryRebuild(companyId);
        this.logs.historyQueued();
    }

    @AsCompany()
    public async rebuild(companyId: string, now: Date = new Date()): Promise<number> {
        const startedAt: Date = new Date();
        await this.rebuilds.markRunning(startedAt);
        this.logs.historyStarted();
        const data: HistorySourceData = await this.source.load(closingDateOf(monthOf(DateUtil.todayInBrazil(now))));
        const input: HistoryInput = await this.inputOf(data, now);
        const byMonth: Map<string, MonthlySnapshotEntry[]> = historyEntriesOf(input);
        const written: string[] = await this.snapshots.replaceHistory(byMonth);
        const ready: boolean = await this.rebuilds.markReady(startedAt, written.length, new Date());
        if (!ready) {
            await this.publisher.requestHistoryFollowUp(companyId, startedAt);
        }
        this.report(input, byMonth, written, { startedAt, followUp: !ready, titles: data.titles.length });
        return written.length;
    }

    @AsCompany()
    public async fail(_companyId: string, error: unknown): Promise<void> {
        await this.rebuilds.markFailed(new Date());
        this.logs.historyFailed(error);
        this.metrics.historyRebuilt('failed');
    }

    private async inputOf(data: HistorySourceData, now: Date): Promise<HistoryInput> {
        const currentMonth: string = monthOf(DateUtil.todayInBrazil(now));
        const assets: AssetHistory[] = assetHistoriesOf(data.positions, data.operations, data.assets, data.classByPosition);
        const months: string[] = historyMonthsOf(firstHistoryDateOf(assets, data.titles), currentMonth);
        const currencies: string[] = foreignCurrenciesOf(data.baseCurrency, assets, data.titles);
        return {
            months,
            baseCurrency: data.baseCurrency,
            assets,
            titles: titleInputsOf(data.titles, data.classByTitle),
            prices: priceBookOf({
                closes: await this.source.closes(priceRequestsOf(assets, months), now),
                reports: await this.snapshots.reportPrices(),
                rates:
                    currencies.length === 0
                        ? new Map<string, ReadonlyMap<string, string>>()
                        : await this.source.rates(currencies, months.map(closingDateOf))
            })
        };
    }

    private report(
        input: HistoryInput,
        byMonth: ReadonlyMap<string, readonly MonthlySnapshotEntry[]>,
        written: readonly string[],
        run: Run
    ): void {
        const rows: MonthlySnapshotEntry[] = [...byMonth.values()].flat();
        notClosingByAsset(rows).forEach((months: number, assetId: string): void => {
            this.logs.historyNotClosing(assetId, months);
        });
        const counts: QualityCounts = countsOf(rows);
        this.metrics.historyNotClosing(counts.notClosing);
        this.metrics.historyRebuilt(run.followUp ? 'follow_up' : 'ready');
        this.logs.historyFinished({
            months: written.length,
            skippedLive: byMonth.size - written.length,
            assets: input.assets.length,
            titles: run.titles,
            ...counts,
            durationMs: Date.now() - run.startedAt.getTime(),
            followUp: run.followUp
        });
    }
}
