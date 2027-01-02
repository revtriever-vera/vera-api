import { DateUtil } from '../../../shared/utils/date.util';
import { transactionPairs, TransactionPairs, PAIR_WINDOW_DAYS } from '../../recurring/services/transaction-pairs';
import { CARD_HISTORY_DAYS, CardPayment, reconcileCardPayments } from './card-statements';
import { addMonths, monthOfDate } from './month';
import { MonthCoverage } from './month-coverage.types';
import { EntryKind, MonthlySurplus, SurplusEntry, SurplusReason, SurplusTransaction } from './monthly-surplus.types';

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

function totalsOf(entries: readonly SurplusEntry[], reasons: Set<SurplusReason>): Record<EntryKind, number> {
    const totals: Record<EntryKind, number> = { income: 0, expense: 0, card_payment: 0, refund: 0, unverified_inflow: 0 };
    for (const item of entries) {
        totals[item.kind] += item.kind === 'unverified_inflow' ? item.amountMinor : item.countedMinor;
    }
    if (totals.unverified_inflow > 0 && totals.unverified_inflow * 10 >= totals.income + totals.unverified_inflow) {
        reasons.add('unverified_inflows');
    }
    return totals;
}

function statusOf(incomeMinor: number, reasons: ReadonlySet<SurplusReason>): MonthlySurplus['status'] {
    if (incomeMinor <= 0) {
        return 'no_income';
    }
    return reasons.size > 0 ? 'partial' : 'certain';
}

export function calculateSurplus(month: string, rows: readonly SurplusTransaction[], coverage: MonthCoverage): MonthlySurplus {
    const reasons: Set<SurplusReason> = new Set();
    if (!coverage.complete) {
        reasons.add('incomplete_month');
    }
    const entries: SurplusEntry[] = entriesOf(month, rows, reasons);
    const totals: Record<EntryKind, number> = totalsOf(entries, reasons);
    const expensesMinor: number = 0 - totals.expense - totals.refund - totals.card_payment;
    return {
        incomeMinor: totals.income,
        expensesMinor,
        undetailedCardMinor: 0 - totals.card_payment,
        unverifiedInflowMinor: totals.unverified_inflow,
        status: statusOf(totals.income, reasons),
        savedMinor: totals.income > 0 ? totals.income - expensesMinor : null,
        reasons: [...reasons],
        coverage,
        entries
    };
}
