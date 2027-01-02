import { DateUtil } from '../../../shared/utils/date.util';
import { transactionPairs, TransactionPairs, PAIR_WINDOW_DAYS } from '../../recurring/services/transaction-pairs';
import { CardPayment } from './card-payment-allocation';
import { reconcileCardPayments } from './card-statements';
import { monthOfDate } from './month';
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

function spendingEntries(row: SurplusTransaction, refund: SurplusTransaction | undefined): SurplusEntry[] {
    if (row.amountMinor > 0) {
        return [row.categoryKind === 'expense' ? entry(row, 'refund') : entry(row, 'unverified_inflow', 0)];
    }
    const expense: SurplusEntry = entry(row, 'expense');
    return refund === undefined ? [expense] : [expense, entry(refund, 'refund', refund.amountMinor, row.id)];
}

function ordinaryEntries(row: SurplusTransaction, refund: SurplusTransaction | undefined, hasIncome: boolean): SurplusEntry[] {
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
    return spendingEntries(row, refund);
}

function isIncome(row: SurplusTransaction): boolean {
    return !row.isCard && row.categoryKind === 'income' && row.amountMinor > 0 && !YIELD.test(row.normalizedDescription);
}

function entriesOf(month: string, rows: readonly SurplusTransaction[]): SurplusEntry[] {
    const from: string = DateUtil.shiftIsoDate(month + '-01', -PAIR_WINDOW_DAYS);
    const pairs: TransactionPairs = transactionPairs(rows, from);
    const cards: ReadonlyMap<string, CardPayment> = reconcileCardPayments(rows, pairs.paymentCredits);
    const skipped: Set<string> = new Set([...pairs.transfers, ...pairs.refunds.values()]);
    const monthly: SurplusTransaction[] = rows.filter(
        (row: SurplusTransaction): boolean => monthOfDate(row.date) === month && !skipped.has(row.id)
    );
    const hasIncome: boolean = monthly.some(isIncome);
    const returned: Map<string, SurplusTransaction> = new Map(
        rows.filter((row: SurplusTransaction): boolean => skipped.has(row.id)).map((row: SurplusTransaction) => [row.id, row])
    );
    return monthly.flatMap((row: SurplusTransaction): SurplusEntry[] => {
        const payment: CardPayment | undefined = cards.get(row.id);
        if (payment === undefined) {
            const refund: string | undefined = pairs.refunds.get(row.id);
            return ordinaryEntries(row, refund === undefined ? undefined : returned.get(refund), hasIncome);
        }
        return [{ ...entry(row, 'card_payment', payment.countedMinor), cardIssue: payment.reason }];
    });
}

function totalsOf(entries: readonly SurplusEntry[], reasons: Set<SurplusReason>): Record<EntryKind, number> {
    const totals: Record<EntryKind, number> = { income: 0, expense: 0, card_payment: 0, refund: 0, unverified_inflow: 0 };
    for (const item of entries) {
        totals[item.kind] += item.kind === 'unverified_inflow' ? item.amountMinor : item.countedMinor;
        if (item.cardIssue !== null) {
            reasons.add(item.cardIssue);
        }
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
    const entries: SurplusEntry[] = entriesOf(month, rows);
    const reasons: Set<SurplusReason> = new Set();
    if (!coverage.complete) {
        reasons.add('incomplete_month');
    }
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
