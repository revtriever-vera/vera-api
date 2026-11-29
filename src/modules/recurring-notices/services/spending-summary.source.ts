import { Injectable } from '@nestjs/common';
import { SummaryLine, SummaryModule, SummaryRequest, WeeklySummarySourcePort } from '../../notices/services/weekly-summary-source.port';
import { RecentAlert, RecurringUpcomingService, UpcomingDebit } from '../../recurring/services/recurring-upcoming.service';
import { latestAlertOf, weekEntryOf } from '../domain/notice-props';
import { ALERT_LOOKBACK_DAYS, WEEK_SPAN_DAYS } from '../domain/recurring-notices.types';
import { weekAlertLine, weekBillsLine } from '../domain/recurring-week-line';

const SUMMARY_ORDER: number = 20;

/** As contas da semana no resumo de segunda: os débitos previstos de segunda a domingo e o alerta de recorrência mais recente dos últimos 6 dias. */
@Injectable()
export class SpendingSummarySource extends WeeklySummarySourcePort {
    public readonly module: SummaryModule = 'spending';
    public readonly order: number = SUMMARY_ORDER;

    public constructor(private readonly upcoming: RecurringUpcomingService) {
        super();
    }

    public async companyIdsWithData(): Promise<readonly string[]> {
        return this.upcoming.companyIdsWithConfirmedAcrossTenants();
    }

    public async linesFor(request: SummaryRequest): Promise<SummaryLine[]> {
        const debits: UpcomingDebit[] = await this.upcoming.debitsFrom(request.date, WEEK_SPAN_DAYS);
        const alerts: RecentAlert[] = await this.upcoming.recentAlerts(request.date, ALERT_LOOKBACK_DAYS);
        const lines: (SummaryLine | null)[] = [
            weekBillsLine(debits.map(weekEntryOf), request.date, request.locale),
            weekAlertLine(latestAlertOf(alerts), request.locale)
        ];
        return lines.filter((line: SummaryLine | null): line is SummaryLine => line !== null);
    }
}
