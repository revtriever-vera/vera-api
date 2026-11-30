import { Injectable } from '@nestjs/common';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import { MonthlyReviewRecordedPayload } from '../../../shared/events/monthly-review-recorded.types';
import { MonthlyReviewPayload } from '../validation/monthly-review.schemas';
import { HISTORY_REBUILD_DEBOUNCE_MS } from '../domain/history-rebuild.types';
import { SIMULATION_PRICES_DELAY_MS } from '../domain/simulation-inputs';
import { DailyPayload, HistoryRebuildPayload, SnapshotPayload, WeeklyPayload } from '../validation/portfolio-watch.schemas';

export function monthlySnapshotJobId(companyId: string, month: string): string {
    return `portfolio-watch-snapshot-${companyId}-${month}`;
}

export function monthlyReviewJobId(companyId: string, month: string): string {
    return `portfolio-watch-review-${companyId}-${month}`;
}

export function reviewRecordedJobId(companyId: string, month: string): string {
    return `portfolio-watch-review-recorded-${companyId}-${month}`;
}

export function dailyJobId(companyId: string, day: string): string {
    return `portfolio-watch-daily-${companyId}-${day}`;
}

export function weeklyJobId(companyId: string, week: string): string {
    return `portfolio-watch-weekly-${companyId}-${week}`;
}

export function historyRebuildJobId(companyId: string): string {
    return `portfolio-history-rebuild-${companyId}`;
}

export function historyFollowUpJobId(companyId: string, startedAt: Date): string {
    return `portfolio-history-rebuild-${companyId}-after-${String(startedAt.getTime())}`;
}

export function simulationPricesJobId(companyId: string): string {
    return `portfolio-simulation-prices-${companyId}`;
}

export function simulationPricesReadJobId(companyId: string, day: string): string {
    return `portfolio-simulation-prices-${companyId}-read-${day}`;
}

@Injectable()
export class PortfolioWatchPublisherService {
    public constructor(private readonly publisher: QueuePublisherPort) {}

    public async requestMonthlySnapshot(companyId: string, month: string): Promise<void> {
        const payload: SnapshotPayload = { companyId, month };
        await this.publisher.publish(QUEUES.portfolioWatch, MESSAGE_TYPES.portfolioWatchMonthlySnapshotCompanyRequested, payload, {
            jobId: monthlySnapshotJobId(companyId, month),
            replaceExisting: true
        });
    }

    public async requestHistoryRebuild(companyId: string): Promise<void> {
        const payload: HistoryRebuildPayload = { companyId };
        await this.publisher.publish(QUEUES.portfolioHistory, MESSAGE_TYPES.portfolioHistoryRebuildRequested, payload, {
            jobId: historyRebuildJobId(companyId),
            delayMs: HISTORY_REBUILD_DEBOUNCE_MS,
            replaceExisting: true
        });
    }

    public async requestHistoryFollowUp(companyId: string, startedAt: Date): Promise<void> {
        const payload: HistoryRebuildPayload = { companyId };
        await this.publisher.publish(QUEUES.portfolioHistory, MESSAGE_TYPES.portfolioHistoryRebuildRequested, payload, {
            jobId: historyFollowUpJobId(companyId, startedAt),
            delayMs: HISTORY_REBUILD_DEBOUNCE_MS
        });
    }

    public async requestSimulationPrices(companyId: string): Promise<void> {
        const payload: HistoryRebuildPayload = { companyId };
        await this.publisher.publish(QUEUES.portfolioHistory, MESSAGE_TYPES.portfolioSimulationPricesRequested, payload, {
            jobId: simulationPricesJobId(companyId),
            delayMs: SIMULATION_PRICES_DELAY_MS,
            replaceExisting: true
        });
    }

    public async requestMissingSimulationPrices(companyId: string, day: string): Promise<void> {
        const payload: HistoryRebuildPayload = { companyId };
        await this.publisher.publish(QUEUES.portfolioHistory, MESSAGE_TYPES.portfolioSimulationPricesRequested, payload, {
            jobId: simulationPricesReadJobId(companyId, day),
            retryFailed: true
        });
    }

    public async requestMonthlyReview(companyId: string, month: string): Promise<void> {
        const payload: MonthlyReviewPayload = { companyId, month };
        await this.publisher.publish(QUEUES.portfolioWatch, MESSAGE_TYPES.portfolioWatchMonthlyReviewCompanyRequested, payload, {
            jobId: monthlyReviewJobId(companyId, month)
        });
    }

    public async reviewRecorded(companyId: string, month: string): Promise<void> {
        const payload: MonthlyReviewRecordedPayload = { companyId, month };
        await this.publisher.publish(QUEUES.selfSustain, MESSAGE_TYPES.portfolioWatchMonthlyReviewRecorded, payload, {
            jobId: reviewRecordedJobId(companyId, month)
        });
    }

    public async requestDaily(companyId: string, day: string): Promise<void> {
        const payload: DailyPayload = { companyId };
        await this.publisher.publish(QUEUES.portfolioWatch, MESSAGE_TYPES.portfolioWatchDailyCompanyRequested, payload, {
            jobId: dailyJobId(companyId, day)
        });
    }

    public async requestWeekly(companyId: string, week: string): Promise<void> {
        const payload: WeeklyPayload = { companyId };
        await this.publisher.publish(QUEUES.portfolioWatch, MESSAGE_TYPES.portfolioWatchWeeklyChangesCompanyRequested, payload, {
            jobId: weeklyJobId(companyId, week)
        });
    }
}
