import { Injectable } from '@nestjs/common';
import { PAIR_WINDOW_DAYS, PAYMENT_DAYS } from '../../recurring/services/transaction-pairs';
import { MonthImportActivity, TransactionImportService } from '../../transactions/services/transaction-import.service';
import {
    AccountDateRange,
    LedgerTransaction,
    MonthlyLedger,
    TransactionReaderService
} from '../../transactions/services/transaction-reader.service';
import { CARD_HISTORY_DAYS } from '../domain/card-statements';
import { MonthConfirmationDomain } from '../domain/month-confirmation.domain';
import { confirmationState, monthCoverage } from '../domain/month-coverage';
import {
    ConfirmationChange,
    ConfirmationResult,
    ConfirmationState,
    MonthCoverage,
    StoredConfirmation
} from '../domain/month-coverage.types';
import { calculateSurplus } from '../domain/monthly-surplus';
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

    public async build(month: string, categories: readonly CategoryInfo[], isPartial: boolean): Promise<MonthlySurplus> {
        const [ledger, periods, current]: [MonthlyLedger, AccountDateRange[], StoredConfirmation | null] = await Promise.all([
            this.transactions.monthlyLedger(month, {
                pairingDays: PAIR_WINDOW_DAYS,
                cardHistoryDays: CARD_HISTORY_DAYS,
                paymentDays: PAYMENT_DAYS,
                paymentCategoryId: categories.find((category: CategoryInfo): boolean => category.systemKey === 'card_payment')?.id ?? null
            }),
            this.imports.declaredPeriods(month),
            this.confirmations.current(month)
        ]);
        const activity: MonthImportActivity | null = current?.confirmed === true ? await this.imports.monthActivity(month) : null;
        const confirmation: ConfirmationState = confirmationState(current, activity?.latestUndo ?? null, activity?.latestUpload ?? null);
        const coverage: MonthCoverage = monthCoverage(month, ledger, periods, confirmation, isPartial);
        return calculateSurplus(month, categorize(ledger.transactions, categories), coverage);
    }

    public async confirm(input: ConfirmationChange): Promise<ConfirmationResult> {
        return this.confirmations.change(input, await this.latestUndo(input.month));
    }

    private async latestUndo(month: string): Promise<Date | null> {
        const undos: Record<string, Date | null> = await this.imports.latestUndos([month]);
        return undos[month] ?? null;
    }
}
