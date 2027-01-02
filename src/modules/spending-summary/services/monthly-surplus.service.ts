import { Injectable } from '@nestjs/common';
import { PAIR_WINDOW_DAYS, PAYMENT_DAYS } from '../../recurring/services/transaction-pairs';
import { TransactionImportService } from '../../transactions/services/transaction-import.service';
import {
    AccountDateRange,
    LedgerTransaction,
    MonthlyLedger,
    TransactionReaderService
} from '../../transactions/services/transaction-reader.service';
import { CARD_HISTORY_DAYS } from '../domain/card-statements';
import { MonthConfirmationDomain } from '../domain/month-confirmation.domain';
import { monthCoverage } from '../domain/month-coverage';
import { ConfirmationChange, ConfirmationResult, MonthConfirmation, MonthCoverage } from '../domain/month-coverage.types';
import { MonthlyPlanDomain } from '../domain/monthly-plan.domain';
import { EffectiveMonthlyPlan, MonthlyPlanChange, MonthlyPlanResult } from '../domain/monthly-plan.types';
import { calculateSurplus } from '../domain/monthly-surplus';
import { MonthlySurplus, SurplusTransaction } from '../domain/monthly-surplus.types';
import { CategoryInfo } from '../domain/spending-summary.types';

type SurplusInputs = [MonthlyLedger, AccountDateRange[], MonthConfirmation, EffectiveMonthlyPlan];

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
        private readonly confirmations: MonthConfirmationDomain,
        private readonly plans: MonthlyPlanDomain
    ) {}

    public async build(month: string, categories: readonly CategoryInfo[], isPartial: boolean): Promise<MonthlySurplus> {
        const [ledger, periods, confirmation, plan]: SurplusInputs = await Promise.all([
            this.transactions.monthlyLedger(month, {
                pairingDays: PAIR_WINDOW_DAYS,
                cardHistoryDays: CARD_HISTORY_DAYS,
                paymentDays: PAYMENT_DAYS,
                paymentCategoryId: categories.find((category: CategoryInfo): boolean => category.systemKey === 'card_payment')?.id ?? null
            }),
            this.imports.declaredPeriods(month),
            this.confirmations.current(month),
            this.plans.effective(month)
        ]);
        const coverage: MonthCoverage = monthCoverage(month, ledger, periods, confirmation, isPartial);
        return calculateSurplus(month, categorize(ledger.transactions, categories), coverage, plan);
    }

    public async confirm(input: ConfirmationChange): Promise<ConfirmationResult> {
        return this.confirmations.change(input);
    }

    public async changePlan(input: MonthlyPlanChange): Promise<MonthlyPlanResult> {
        return this.plans.change(input);
    }
}
