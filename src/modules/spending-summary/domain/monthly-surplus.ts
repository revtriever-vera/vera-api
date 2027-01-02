import { DateUtil } from '../../../shared/utils/date.util';
import { transactionPairs, TransactionPairs, PAIR_WINDOW_DAYS } from '../../recurring/services/transaction-pairs';
import { CardPayment, CARD_WINDOW_DAYS, reconcileCardPayments } from './card-statements';
import { addMonths, monthOfDate } from './month';
import { MonthCoverage } from './month-coverage.types';
import { EntryKind, MonthlySurplus, SurplusEntry, SurplusReason, SurplusTransaction } from './monthly-surplus.types';

interface RelevantRows {
    readonly monthly: readonly SurplusTransaction[];
    readonly cards: ReadonlyMap<string, CardPayment>;
    readonly refunds: ReadonlyMap<string, SurplusTransaction>;
}

interface Totals {
    incomeMinor: number;
    expensesMinor: number;
    undetailedCardMinor: number;
    unverifiedInflowMinor: number;
}

export function surplusWindow(month: string): { fromDate: string; toDate: string } {
    return {
        fromDate: DateUtil.shiftIsoDate(month + '-01', -2 * CARD_WINDOW_DAYS - PAIR_WINDOW_DAYS),
        toDate: DateUtil.shiftIsoDate(addMonths(month, 1) + '-01', CARD_WINDOW_DAYS + PAIR_WINDOW_DAYS - 1)
    };
}

function pairedRows(pairs: ReadonlyMap<string, string>, byId: ReadonlyMap<string, SurplusTransaction>): Map<string, SurplusTransaction> {
    const matches: Map<string, SurplusTransaction> = new Map();
    for (const [debit, credit] of pairs) {
        const row: SurplusTransaction | undefined = byId.get(credit);
        if (row !== undefined) {
            matches.set(debit, row);
        }
    }
    return matches;
}

function relevantRows(month: string, rows: readonly SurplusTransaction[]): RelevantRows {
    const pairs: TransactionPairs = transactionPairs(rows);
    const byId: ReadonlyMap<string, SurplusTransaction> = new Map(
        rows.map((row: SurplusTransaction): [string, SurplusTransaction] => [row.id, row])
    );
    const refunds: ReadonlyMap<string, SurplusTransaction> = pairedRows(pairs.refunds, byId);
    const credits: ReadonlyMap<string, SurplusTransaction> = pairedRows(pairs.paymentCredits, byId);
    const returned: ReadonlySet<string> = new Set(pairs.refunds.values());
    const remaining: SurplusTransaction[] = rows.filter(
        (row: SurplusTransaction): boolean => !pairs.transfers.has(row.id) && !returned.has(row.id)
    );
    return {
        monthly: remaining.filter((row: SurplusTransaction): boolean => monthOfDate(row.date) === month),
        cards: reconcileCardPayments(remaining, refunds, credits),
        refunds
    };
}

function entry(row: SurplusTransaction, kind: EntryKind, countedMinor: number, refundOfId: string | null = null): SurplusEntry {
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

function ordinaryEntries(row: SurplusTransaction, refund: SurplusTransaction | undefined): SurplusEntry[] {
    if (row.categoryKind === 'transfer') {
        return [];
    }
    if (row.categoryKind === 'income') {
        return [entry(row, 'income', row.amountMinor)];
    }
    if (row.amountMinor > 0) {
        return row.categoryKind === 'expense' ? [entry(row, 'refund', row.amountMinor)] : [entry(row, 'unverified_inflow', 0)];
    }
    const entries: SurplusEntry[] = [entry(row, 'expense', row.amountMinor)];
    if (refund !== undefined) {
        entries.push(entry(refund, 'refund', refund.amountMinor, row.id));
    }
    return entries;
}

function entriesOf(rows: RelevantRows, reasons: Set<SurplusReason>): SurplusEntry[] {
    return rows.monthly.flatMap((row: SurplusTransaction): SurplusEntry[] => {
        const payment: CardPayment | undefined = rows.cards.get(row.id);
        if (payment === undefined) {
            return ordinaryEntries(row, rows.refunds.get(row.id));
        }
        if (payment.reason !== null) {
            reasons.add(payment.reason);
        }
        const counted: number = payment.undetailedMinor === 0 ? 0 : -payment.undetailedMinor;
        return [{ ...entry(row, 'card_payment', counted), cardIssue: payment.reason }];
    });
}

function totalsOf(entries: readonly SurplusEntry[]): Totals {
    const totals: Totals = { incomeMinor: 0, expensesMinor: 0, undetailedCardMinor: 0, unverifiedInflowMinor: 0 };
    for (const item of entries) {
        if (item.kind === 'income') {
            totals.incomeMinor += item.countedMinor;
            continue;
        }
        if (item.kind === 'unverified_inflow') {
            totals.unverifiedInflowMinor += item.amountMinor;
            continue;
        }
        totals.expensesMinor -= item.countedMinor;
        if (item.kind === 'card_payment') {
            totals.undetailedCardMinor -= item.countedMinor;
        }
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
    const entries: SurplusEntry[] = entriesOf(relevantRows(month, rows), reasons);
    const totals: Totals = totalsOf(entries);
    const { incomeMinor, expensesMinor, unverifiedInflowMinor }: Totals = totals;
    if (unverifiedInflowMinor > 0 && unverifiedInflowMinor * 10 >= incomeMinor + unverifiedInflowMinor) {
        reasons.add('unverified_inflows');
    }
    return {
        ...totals,
        status: statusOf(incomeMinor, reasons),
        savedMinor: incomeMinor > 0 ? incomeMinor - expensesMinor : null,
        reasons: [...reasons],
        coverage,
        entries
    };
}
