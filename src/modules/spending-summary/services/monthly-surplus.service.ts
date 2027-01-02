import { Injectable } from '@nestjs/common';
import { TransactionImportService } from '../../transactions/services/transaction-import.service';
import {
    AccountDateRange,
    LedgerTransaction,
    MonthlyLedger,
    TransactionReaderService
} from '../../transactions/services/transaction-reader.service';
import { MonthConfirmationDomain } from '../domain/month-confirmation.domain';
import { monthCoverage } from '../domain/month-coverage';
import { ConfirmationChange, ConfirmationResult, MonthConfirmation, MonthCoverage } from '../domain/month-coverage.types';
import { calculateSurplus, surplusWindow } from '../domain/monthly-surplus';
import { MonthlySurplus, SurplusTransaction } from '../domain/monthly-surplus.types';
import { CategoryInfo } from '../domain/spending-summary.types';

function categorize(rows: readonly LedgerTransaction[], categories: readonly CategoryInfo[]): SurplusTransaction[] {
    const index: ReadonlyMap<string, CategoryInfo> = new Map(
        categories.map((category: CategoryInfo): [string, CategoryInfo] => [category.id, category])
    );
    return rows.map((row: LedgerTransaction): SurplusTransaction => {
        const category: CategoryInfo | undefined = row.categoryId === null ? undefined : index.get(row.categoryId);
        return { ...row, categoryKind: category?.kind ?? null, categoryKey: category?.systemKey ?? null };
    });
}

@Injectable()
export class MonthlySurplusService {
    public constructor(
        private readonly transactions: TransactionReaderService,
        private readonly imports: TransactionImportService,
        private readonly confirmations: MonthConfirmationDomain
    ) {}

    public async build(month: string, categories: readonly CategoryInfo[]): Promise<MonthlySurplus> {
        const [ledger, periods, confirmation]: [MonthlyLedger, AccountDateRange[], MonthConfirmation] = await Promise.all([
            this.transactions.monthlyLedger(month, surplusWindow(month)),
            this.imports.declaredPeriods(month),
            this.confirmations.current(month)
        ]);
        const coverage: MonthCoverage = monthCoverage(month, ledger, periods, confirmation);
        return calculateSurplus(month, categorize(ledger.transactions, categories), coverage);
    }

    public async confirm(input: ConfirmationChange): Promise<ConfirmationResult> {
        return this.confirmations.change(input);
    }
}
