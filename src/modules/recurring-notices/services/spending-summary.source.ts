import { Injectable } from '@nestjs/common';
import { SummaryLine, SummaryModule, SummaryRequest, WeeklySummarySourcePort } from '../../notices/services/weekly-summary-source.port';
import { RecurringUpcomingService } from '../../recurring/services/recurring-upcoming.service';
import { TransactionReaderService } from '../../transactions/services/transaction-reader.service';

const SUMMARY_ORDER: number = 20;

/** As contas com gastos entram no resumo da semana. As linhas de gastos são do #470; até lá esta origem não escreve linha. */
@Injectable()
export class SpendingSummarySource extends WeeklySummarySourcePort {
    public readonly module: SummaryModule = 'spending';
    public readonly order: number = SUMMARY_ORDER;

    public constructor(
        private readonly upcoming: RecurringUpcomingService,
        private readonly transactions: TransactionReaderService
    ) {
        super();
    }

    public async companyIdsWithData(): Promise<readonly string[]> {
        return [
            ...new Set([
                ...(await this.upcoming.companyIdsWithConfirmedAcrossTenants()),
                ...(await this.transactions.companyIdsWithRealAcrossTenants())
            ])
        ];
    }

    public linesFor(_request: SummaryRequest): Promise<SummaryLine[]> {
        return Promise.resolve([]);
    }
}
