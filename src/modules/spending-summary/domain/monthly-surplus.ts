import { DateUtil } from '../../../shared/utils/date.util';
import { transactionPairs, TransactionPairs, PAIR_WINDOW_DAYS } from '../../recurring/services/transaction-pairs';
import { CARD_HISTORY_DAYS, CardPayment, reconcileCardPayments } from './card-statements';
import { addMonths, monthOfDate } from './month';
import { MonthCoverage } from './month-coverage.types';
import { EffectiveMonthlyPlan, MonthlyPlanValue, NO_MONTHLY_PLAN } from './monthly-plan.types';
import {
    EntryKind,
    MonthlySurplus,
    SurplusEntry,
    SurplusIncome,
    SurplusReason,
    SurplusSavingsGoal,
    SurplusTransaction
} from './monthly-surplus.types';

const YIELD: RegExp = /\bRENDIMENTOS?\b/;

function entry(
    row: SurplusTransaction,
    kind: EntryKind,
    countedMinor: number = row.amountMinor,
    refundOfId: string | null = null
): SurplusEntry {
    return {
        transactionId: row.id,
        accountId: row.accountId,
        categoryId: row.categoryId,
        date: row.date,
        description: row.description,
        kind,
        amountMinor: row.amountMinor,
        countedMinor,
        refundOfId,
        cardIssue: null
    };
}

function ordinaryEntries(row: SurplusTransaction, hasIncome: boolean): SurplusEntry[] {
    if (row.categoryKey === 'card_payment') {
        return [];
    }
    if (row.isCard && row.amountMinor > 0) {
        return [entry(row, 'refund')];
    }
    if (row.categoryKind === 'transfer') {
        return [];
    }
    if (!row.isCard && row.categoryKind === 'income') {
        return [entry(row, 'income', hasIncome ? row.amountMinor : 0)];
    }
    if (row.amountMinor > 0) {
        return [row.categoryKind === 'expense' ? entry(row, 'refund') : entry(row, 'unverified_inflow', 0)];
    }
    return [entry(row, 'expense')];
}

function isIncome(row: SurplusTransaction): boolean {
    return !row.isCard && row.categoryKind === 'income' && row.amountMinor > 0 && !YIELD.test(row.normalizedDescription);
}

function monthlyRows(month: string, rows: readonly SurplusTransaction[], pairs: TransactionPairs): SurplusTransaction[] {
    const local: Set<string> = new Set();
    for (const row of rows) {
        if (monthOfDate(row.date) === month) {
            local.add(row.id);
        }
    }
    return rows.filter(
        (row: SurplusTransaction): boolean =>
            local.has(pairs.refundOf.get(row.id) ?? row.id) && !pairs.transfers.has(row.id) && !pairs.cardCredits.has(row.id)
    );
}

function collectCardIssues(month: string, payments: ReadonlyMap<string, CardPayment>, reasons: Set<SurplusReason>): void {
    const from: string = month + '-01';
    const until: string = DateUtil.shiftIsoDate(addMonths(month, 1) + '-01', CARD_HISTORY_DAYS);
    for (const { date, reason } of payments.values()) {
        if (reason !== null && date >= from && date < until) {
            reasons.add(reason);
        }
    }
}

function entriesOf(month: string, rows: readonly SurplusTransaction[], reasons: Set<SurplusReason>): SurplusEntry[] {
    const from: string = DateUtil.shiftIsoDate(month + '-01', -PAIR_WINDOW_DAYS);
    const pairs: TransactionPairs = transactionPairs(rows, from);
    const payments: ReadonlyMap<string, CardPayment> = reconcileCardPayments(rows, pairs);
    collectCardIssues(month, payments, reasons);
    const monthly: SurplusTransaction[] = monthlyRows(month, rows, pairs);
    const hasIncome: boolean = monthly.some((row: SurplusTransaction): boolean => !pairs.refundOf.has(row.id) && isIncome(row));
    return monthly.flatMap((row: SurplusTransaction): SurplusEntry[] => {
        const refundOf: string | undefined = pairs.refundOf.get(row.id);
        if (refundOf !== undefined) {
            return [entry(row, 'refund', row.amountMinor, refundOf)];
        }
        const payment: CardPayment | undefined = payments.get(row.id);
        return payment === undefined
            ? ordinaryEntries(row, hasIncome)
            : [{ ...entry(row, 'card_payment', payment.countedMinor), cardIssue: payment.reason }];
    });
}

function totalsOf(entries: readonly SurplusEntry[], reasons: Set<SurplusReason>, hasDeclaredIncome: boolean): Record<EntryKind, number> {
    const totals: Record<EntryKind, number> = { income: 0, expense: 0, card_payment: 0, refund: 0, unverified_inflow: 0 };
    for (const item of entries) {
        totals[item.kind] += item.kind === 'unverified_inflow' ? item.amountMinor : item.countedMinor;
    }
    const significantUnverified: boolean =
        totals.unverified_inflow > 0 && totals.unverified_inflow * 10 >= totals.income + totals.unverified_inflow;
    if (!hasDeclaredIncome && significantUnverified) {
        reasons.add('unverified_inflows');
    }
    return totals;
}

function incomeOf(statementMinor: number, declared: MonthlyPlanValue): SurplusIncome {
    if (declared.amountMinor !== null) {
        return {
            source: 'declared',
            effectiveMinor: declared.amountMinor,
            statementMinor,
            declaredMinor: declared.amountMinor,
            declaredEffectiveFrom: declared.effectiveFrom,
            declaredRevision: declared.revision
        };
    }
    return {
        source: statementMinor > 0 ? 'statement' : 'none',
        effectiveMinor: statementMinor > 0 ? statementMinor : null,
        statementMinor,
        declaredMinor: null,
        declaredEffectiveFrom: null,
        declaredRevision: declared.revision
    };
}

function savingsGoalOf(goal: MonthlyPlanValue, savedMinor: number | null): SurplusSavingsGoal {
    if (goal.amountMinor === null) {
        return { defined: false, amountMinor: null, effectiveFrom: null, revision: goal.revision, gapMinor: null, excessMinor: null };
    }
    return {
        defined: true,
        amountMinor: goal.amountMinor,
        effectiveFrom: goal.effectiveFrom,
        revision: goal.revision,
        gapMinor: savedMinor === null ? null : Math.max(0, goal.amountMinor - savedMinor),
        excessMinor: savedMinor === null ? null : Math.max(0, savedMinor - goal.amountMinor)
    };
}

function statusOf(effectiveIncomeMinor: number | null, reasons: ReadonlySet<SurplusReason>): MonthlySurplus['status'] {
    if (effectiveIncomeMinor === null || effectiveIncomeMinor <= 0) {
        return 'no_income';
    }
    return reasons.size > 0 ? 'partial' : 'certain';
}

function reportedEntries(entries: readonly SurplusEntry[], hasDeclaredIncome: boolean): SurplusEntry[] {
    if (!hasDeclaredIncome) {
        return [...entries];
    }
    return entries.map((item: SurplusEntry): SurplusEntry => (item.kind === 'income' ? { ...item, countedMinor: 0 } : item));
}

function assembleSurplus(
    totals: Record<EntryKind, number>,
    reasons: ReadonlySet<SurplusReason>,
    coverage: MonthCoverage,
    entries: readonly SurplusEntry[],
    plan: EffectiveMonthlyPlan
): MonthlySurplus {
    const expensesMinor: number = 0 - totals.expense - totals.refund - totals.card_payment;
    const income: SurplusIncome = incomeOf(totals.income, plan.income);
    const savedMinor: number | null = income.effectiveMinor === null ? null : income.effectiveMinor - expensesMinor;
    return {
        incomeMinor: income.effectiveMinor ?? 0,
        income,
        expensesMinor,
        undetailedCardMinor: 0 - totals.card_payment,
        unverifiedInflowMinor: totals.unverified_inflow,
        status: statusOf(income.effectiveMinor, reasons),
        savedMinor,
        savingsGoal: savingsGoalOf(plan.savingsGoal, savedMinor),
        reasons: [...reasons],
        coverage,
        entries: reportedEntries(entries, plan.income.amountMinor !== null)
    };
}

export function calculateSurplus(
    month: string,
    rows: readonly SurplusTransaction[],
    coverage: MonthCoverage,
    plan: EffectiveMonthlyPlan = NO_MONTHLY_PLAN
): MonthlySurplus {
    const reasons: Set<SurplusReason> = new Set();
    if (!coverage.complete) {
        reasons.add('incomplete_month');
    }
    const entries: SurplusEntry[] = entriesOf(month, rows, reasons);
    const totals: Record<EntryKind, number> = totalsOf(entries, reasons, plan.income.amountMinor !== null);
    return assembleSurplus(totals, reasons, coverage, entries, plan);
}
