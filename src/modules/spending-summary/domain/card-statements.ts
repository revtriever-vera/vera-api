import { DateUtil } from '../../../shared/utils/date.util';
import { normalizeDescription } from '../../spending-categories/services/description-normalizer.service';
import { CardIssue, SurplusTransaction } from './monthly-surplus.types';

export const CARD_WINDOW_DAYS: number = 45;

export interface CardPayment {
    readonly undetailedMinor: number;
    readonly reason: CardIssue | null;
}

interface DailyCharges {
    readonly date: string;
    readonly refunds: Map<string, number>;
    amount: number;
}

interface Bill {
    readonly card: SurplusTransaction;
    readonly institution: string;
    readonly days: Map<string, DailyCharges>;
    readonly paymentsByPriorTotal: Map<number, SurplusTransaction>;
    paid: number;
}

interface Balance {
    readonly bill: Bill;
    readonly days: readonly DailyCharges[];
    readonly total: number;
    readonly latest: string;
}

function byDate(a: SurplusTransaction, b: SurplusTransaction): number {
    return a.date.localeCompare(b.date) || a.id.localeCompare(b.id);
}

function isCharge(row: SurplusTransaction): boolean {
    if (!row.isCard || row.categoryKind === 'transfer' || row.categoryKind === 'income') {
        return false;
    }
    return row.amountMinor < 0 || row.categoryKind === 'expense';
}

function addCharge(bill: Bill, row: SurplusTransaction, refund: SurplusTransaction | undefined): void {
    const day: DailyCharges = bill.days.get(row.date) ?? { date: row.date, amount: 0, refunds: new Map() };
    day.amount -= row.amountMinor;
    if (refund !== undefined) {
        day.refunds.set(refund.date, (day.refunds.get(refund.date) ?? 0) + refund.amountMinor);
    }
    bill.days.set(row.date, day);
}

function billsOf(rows: readonly SurplusTransaction[], refunds: ReadonlyMap<string, SurplusTransaction>): Bill[] {
    const bills: Map<string, Bill> = new Map();
    const charges: SurplusTransaction[] = rows.filter(isCharge).sort(byDate);
    for (const row of charges) {
        const key: string = row.accountId + ':' + (row.importId ?? '');
        const bill: Bill = bills.get(key) ?? {
            card: row,
            institution: normalizeDescription(row.institutionName ?? ''),
            days: new Map(),
            paymentsByPriorTotal: new Map(),
            paid: 0
        };
        addCharge(bill, row, refunds.get(row.id));
        bills.set(key, bill);
    }
    return [...bills.values()];
}

function amountOn(day: DailyCharges, date: string): number {
    let amount: number = day.amount;
    for (const [posted, refund] of day.refunds) {
        if (posted <= date) {
            amount -= refund;
        }
    }
    return amount;
}

function balanceOf(bill: Bill, cutoff: string, date: string): Balance {
    const days: DailyCharges[] = [...bill.days.values()].filter((day: DailyCharges): boolean => day.date >= cutoff && day.date <= date);
    const total: number = days.reduce((sum: number, day: DailyCharges): number => sum + amountOn(day, date), 0);
    return { bill, days, total, latest: days.at(-1)?.date ?? '' };
}

function matchingCards(bills: readonly Bill[], payment: SurplusTransaction, credit: SurplusTransaction | undefined): readonly Bill[] {
    const last4: string | null = /(?:^|\D)(\d{4})(?!\d)/.exec(payment.description)?.[1] ?? null;
    if (credit?.isCard === true && (last4 === null || credit.numberLast4 === null || credit.numberLast4 === last4)) {
        return bills.filter(({ card }: Bill): boolean => card.accountId === credit.accountId);
    }
    return last4 === null ? bills : bills.filter(({ card }: Bill): boolean => card.numberLast4 === last4);
}

function candidatesFor(bills: readonly Bill[], payment: SurplusTransaction, credit: SurplusTransaction | undefined): Balance[] {
    const cutoff: string = DateUtil.shiftIsoDate(payment.date, -CARD_WINDOW_DAYS);
    const candidates: Balance[] = matchingCards(bills, payment, credit)
        .map((bill: Bill): Balance => balanceOf(bill, cutoff, payment.date))
        .filter((balance: Balance): boolean => balance.total > 0)
        .sort((a: Balance, b: Balance): number => b.latest.localeCompare(a.latest));
    const named: Balance[] = candidates.filter(
        ({ bill }: Balance): boolean => bill.institution !== '' && payment.normalizedDescription.includes(bill.institution)
    );
    return named.length > 0 ? named : candidates;
}

function chooseBill(candidates: readonly Balance[], amount: number): Balance | undefined {
    const exact: Balance | undefined = candidates.find((balance: Balance): boolean => balance.total === amount);
    if (exact !== undefined) {
        return exact;
    }
    const cards: Set<string> = new Set(candidates.map(({ bill }: Balance): string => bill.card.accountId));
    return cards.size === 1 ? candidates[0] : undefined;
}

function settleIfExact(balance: Balance, payment: SurplusTransaction, results: Map<string, CardPayment>): void {
    const { bill, days, total }: Balance = balance;
    bill.paymentsByPriorTotal.set(bill.paid, payment);
    bill.paid -= payment.amountMinor;
    const paidBeforeGroup: number = bill.paid - total;
    const first: SurplusTransaction | undefined = bill.paymentsByPriorTotal.get(paidBeforeGroup);
    if (first === undefined || first.date < (days[0]?.date ?? '')) {
        return;
    }
    for (const [priorTotal, part] of bill.paymentsByPriorTotal) {
        if (priorTotal >= paidBeforeGroup) {
            results.set(part.id, { undetailedMinor: 0, reason: null });
        }
    }
    bill.paymentsByPriorTotal.clear();
    bill.paid = 0;
    for (const day of days) {
        bill.days.delete(day.date);
    }
}

function coverDifference(balance: Balance | undefined, payment: SurplusTransaction): CardPayment {
    if (balance === undefined) {
        return { undetailedMinor: -payment.amountMinor, reason: 'missing_card_statement' };
    }
    const amount: number = -payment.amountMinor;
    let left: number = amount;
    for (const day of balance.days) {
        const due: number = amountOn(day, payment.date);
        if (amount < balance.total && left < due) {
            day.amount -= left;
            break;
        }
        balance.bill.days.delete(day.date);
        left -= due;
    }
    return { undetailedMinor: Math.max(0, amount - balance.total), reason: 'card_total_mismatch' };
}

export function reconcileCardPayments(
    rows: readonly SurplusTransaction[],
    refunds: ReadonlyMap<string, SurplusTransaction>,
    credits: ReadonlyMap<string, SurplusTransaction>
): ReadonlyMap<string, CardPayment> {
    const bills: Bill[] = billsOf(rows, refunds);
    const payments: SurplusTransaction[] = rows
        .filter((row: SurplusTransaction): boolean => row.categoryKey === 'card_payment' && row.amountMinor < 0)
        .sort(byDate);
    const results: Map<string, CardPayment> = new Map();
    const match = (payment: SurplusTransaction): Balance | undefined =>
        chooseBill(candidatesFor(bills, payment, credits.get(payment.id)), -payment.amountMinor);
    for (const payment of payments) {
        const balance: Balance | undefined = match(payment);
        if (balance !== undefined) {
            settleIfExact(balance, payment, results);
        }
    }
    for (const payment of payments) {
        if (!results.has(payment.id)) {
            results.set(payment.id, coverDifference(match(payment), payment));
        }
    }
    return results;
}
