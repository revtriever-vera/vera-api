import { Injectable } from '@nestjs/common';
import { InvestmentOperationsReaderService, OperationRecord } from '../../positions/services/investment-operations-reader.service';
import { IncomeSource, ReviewLedgerEntry } from '../domain/monthly-review.types';
import { PortfolioIncomeLedgerDomain } from '../domain/portfolio-income-ledger.domain';
import { MonthIncome, monthIncomeOf } from '../domain/review-income';
import { firstDayOf, lastDayOf } from '../domain/review-months';

export interface IncomeMonth {
    readonly month: string;
    readonly amountMinor: number;
    readonly source: IncomeSource;
    readonly hasIncome: boolean;
    readonly excludedCount: number;
}

function earliest(dates: readonly (string | null)[]): string | null {
    return dates.reduce<string | null>(
        (first: string | null, date: string | null): string | null => (date !== null && (first === null || date < first) ? date : first),
        null
    );
}

@Injectable()
export class PortfolioIncomeHistoryService {
    public constructor(
        private readonly operations: InvestmentOperationsReaderService,
        private readonly ledger: PortfolioIncomeLedgerDomain
    ) {}

    public async firstMonth(): Promise<string | null> {
        const [firstTrade, firstIncome, firstPayment]: [string | null, string | null, string | null] = await Promise.all([
            this.operations.firstTradeDate(),
            this.operations.firstIncomeDate(),
            this.ledger.firstPaymentDate()
        ]);
        const dates: (string | null)[] = firstIncome === null ? [firstPayment] : [firstTrade, firstPayment];
        return earliest(dates)?.slice(0, 7) ?? null;
    }

    public async monthly(months: readonly string[], baseCurrency: string): Promise<IncomeMonth[]> {
        return Promise.all(months.map(async (month: string): Promise<IncomeMonth> => this.monthOf(month, baseCurrency)));
    }

    private async monthOf(month: string, baseCurrency: string): Promise<IncomeMonth> {
        const [operations, ledger]: [OperationRecord[], ReviewLedgerEntry[]] = await Promise.all([
            this.operations.incomeTradedBetween(firstDayOf(month), lastDayOf(month)),
            this.ledger.paidBetween(firstDayOf(month), lastDayOf(month))
        ]);
        const income: MonthIncome = monthIncomeOf(operations, ledger, baseCurrency);
        return {
            month,
            amountMinor: income.result.amountMinor,
            source: income.result.source,
            hasIncome: operations.length > 0 || income.byAsset.size > 0,
            excludedCount: income.excludedCount
        };
    }
}
