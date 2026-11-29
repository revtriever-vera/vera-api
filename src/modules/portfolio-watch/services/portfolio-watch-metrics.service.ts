import { Injectable } from '@nestjs/common';
import { MetricsService } from '../../../core/observability/metrics.service';

const HISTORY_NOT_CLOSING_TOTAL: string = 'vera_portfolio_history_not_closing_total';
const HISTORY_REBUILDS_TOTAL: string = 'vera_portfolio_history_rebuilds_total';

@Injectable()
export class PortfolioWatchMetricsService {
    public constructor(private readonly metrics: MetricsService) {}

    public historyNotClosing(rows: number): void {
        if (rows > 0) {
            this.metrics.count(HISTORY_NOT_CLOSING_TOTAL, {}, rows);
        }
    }

    public historyRebuilt(outcome: 'ready' | 'follow_up' | 'failed'): void {
        this.metrics.count(HISTORY_REBUILDS_TOTAL, { outcome });
    }
}
