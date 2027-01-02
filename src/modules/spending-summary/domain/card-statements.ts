import { DateUtil } from '../../../shared/utils/date.util';
import { bankMention } from '../../issuers/services/bank-mention';
import { TransactionPairs } from '../../recurring/services/transaction-pairs';
import { monthOfDate } from './month';
import { CardIssue, SurplusTransaction } from './monthly-surplus.types';

const CUT_DAYS: number = 15;
const NEXT_BILL_DAYS: number = 45;
export const CARD_HISTORY_DAYS: number = 45;
const LAST_FOUR: RegExp = /(?:\bFINAL\b|\bCART[AÃ]O\b|\*{2,4})[ :#-]*(\d{4})\b(?![./-]\d)/gi;

export interface CardPayment {
    readonly month: string;
    readonly countedMinor: number;
    reason: CardIssue | null;
}

interface Card {
    readonly last4: string | null;
    readonly bank: string | undefined;
    readonly changes: Map<string, number>;
    readonly unexplained: CardPayment[];
    debt: number;
}

interface Ledger {
    debt: number;
    readonly refunds: Map<string, number>;
}

interface Due {
    readonly date: string;
    readonly amount: number;
    readonly pool: ReadonlySet<Card>;
}

interface Settlement {
    readonly card: Card;
    readonly open: number;
    readonly exact: boolean;
}

function cardsOf(rows: readonly SurplusTransaction[]): Map<string, Card> {
    const cards: Map<string, Card> = new Map();
    for (const row of rows) {
        if (row.isCard && !cards.has(row.accountId)) {
            cards.set(row.accountId, {
                last4: row.numberLast4,
                bank: bankMention(row.institutionName ?? ''),
                changes: new Map(),
                unexplained: [],
                debt: 0
            });
        }
    }
    return cards;
}

function candidates(cards: ReadonlyMap<string, Card>, row: SurplusTransaction): Card[] {
    const text: string = row.description.replace(/\bCART[AÃ]O\s+(?:19|20)\d{2}\b/gi, ' ');
    const final: string | undefined = [...text.matchAll(LAST_FOUR)].at(-1)?.[1];
    const bank: string | undefined = bankMention(row.normalizedDescription) ?? bankMention(row.description);
    const pool: Card[] = [...cards.values()].filter(
        (card: Card): boolean => bank === undefined || card.bank === undefined || card.bank === bank
    );
    if (final === undefined) {
        return pool;
    }
    const named: Card[] = pool.filter((card: Card): boolean => card.last4 === final);
    return named.length > 0 ? named : pool.filter((card: Card): boolean => card.last4 === null);
}

function post(ledger: Ledger, card: Card | undefined, row: SurplusTransaction): void {
    if (card === undefined) {
        return;
    }
    ledger.debt -= row.amountMinor;
    card.debt -= row.amountMinor;
    if (row.amountMinor > 0) {
        ledger.refunds.set(row.date, (ledger.refunds.get(row.date) ?? 0) + row.amountMinor);
    }
}

function pay(ledger: Ledger, date: string, amount: number, unknown: number): number {
    const since: string = DateUtil.shiftIsoDate(date, -CUT_DAYS);
    let credit: number = 0;
    for (const [day, refund] of ledger.refunds) {
        if (day < since) {
            ledger.refunds.delete(day);
            continue;
        }
        credit += refund;
    }
    const excess: number = Math.min(amount, Math.max(0, unknown, amount - ledger.debt - credit));
    ledger.debt -= amount - excess;
    return excess;
}

function spentBefore(card: Card, date: string): ReadonlySet<number> {
    const sums: Set<number> = new Set([0]);
    let sum: number = 0;
    for (let offset: number = 0; offset < CUT_DAYS; offset++) {
        sum += card.changes.get(DateUtil.shiftIsoDate(date, -offset)) ?? 0;
        sums.add(sum);
    }
    return sums;
}

function spentUntil(card: Card, from: string, to: string): number {
    let sum: number = 0;
    for (const [date, change] of card.changes) {
        if (date > from && date <= to) {
            sum += change;
        }
    }
    return sum;
}

function nextPayments(card: Card, due: Due, later: readonly Due[]): Due[] {
    const limit: string = DateUtil.shiftIsoDate(due.date, NEXT_BILL_DAYS);
    let total: number = 0;
    return later
        .filter((next: Due): boolean => next.date <= limit && next.pool.has(card))
        .flatMap((next: Due): Due[] => {
            total += next.amount;
            return total === next.amount ? [next] : [next, { ...next, amount: total }];
        });
}

function closesLater(card: Card, due: Due, next: Due, open: number): boolean {
    return spentBefore(card, next.date).has(open + spentUntil(card, due.date, next.date) - next.amount);
}

function settle(card: Card, due: Due, later: readonly Due[]): Settlement | null {
    const recent: ReadonlySet<number> = spentBefore(card, due.date);
    const rest: number = card.debt - due.amount;
    if (recent.has(rest)) {
        return { card, open: rest, exact: true };
    }
    const next: readonly Due[] = due.pool.size === 1 ? nextPayments(card, due, later) : [];
    const open: number | undefined = [rest, ...recent].find((value: number): boolean =>
        next.some((item: Due): boolean => closesLater(card, due, item, value))
    );
    return open === undefined || open === rest ? null : { card, open, exact: false };
}

function settlementOf(due: Due, later: readonly Due[]): Settlement | null {
    const all: Settlement[] = [...due.pool]
        .map((card: Card): Settlement | null => settle(card, due, later))
        .filter((item: Settlement | null): item is Settlement => item !== null);
    const exact: Settlement[] = all.filter((item: Settlement): boolean => item.exact);
    const found: readonly Settlement[] = exact.length > 0 ? exact : all;
    return found.length === 1 ? (found[0] ?? null) : null;
}

function reasonOf(due: Due, payment: CardPayment): CardIssue {
    return payment.countedMinor === -due.amount ? 'missing_card_statement' : 'card_total_mismatch';
}

function settleCard(card: Card, due: Due, settlement: Settlement | null, payment: CardPayment): void {
    const explained: boolean = payment.countedMinor === 0;
    card.debt = settlement?.open ?? card.debt - due.amount;
    if (explained && settlement?.exact === true) {
        for (const prior of card.unexplained.splice(0)) {
            prior.reason = null;
        }
        return;
    }
    payment.reason = reasonOf(due, payment);
    if (explained && settlement === null && card.debt >= 0) {
        card.unexplained.push(payment);
        return;
    }
    card.debt = Math.max(0, card.debt);
    card.unexplained.length = 0;
}

function explain(due: Due, settlement: Settlement | null, payment: CardPayment): void {
    const [only, ...others]: Card[] = [...due.pool];
    const card: Card | undefined = settlement?.card ?? (others.length === 0 ? only : undefined);
    if (card !== undefined) {
        settleCard(card, due, settlement, payment);
        return;
    }
    payment.reason = only === undefined ? 'missing_card_statement' : 'ambiguous_card_payment';
}

function historyStart(rows: readonly SurplusTransaction[]): string {
    let first: string | undefined;
    for (const row of rows) {
        if (!row.isCard && (first === undefined || row.date < first)) {
            first = row.date;
        }
    }
    return first === undefined ? '' : DateUtil.shiftIsoDate(first, -CARD_HISTORY_DAYS);
}

function eventsOf(rows: readonly SurplusTransaction[], pairs: TransactionPairs): SurplusTransaction[] {
    const paired: Set<string> = new Set(Array.from(pairs.paymentCredits.values(), ({ id }: { id: string }): string => id));
    const since: string = historyStart(rows);
    const isPayment = (row: SurplusTransaction): boolean => !row.isCard || pairs.cardCredits.has(row.id);
    return rows
        .filter((row: SurplusTransaction): boolean =>
            row.isCard
                ? row.date >= since && !paired.has(row.id)
                : row.amountMinor < 0 && (row.categoryKey === 'card_payment' || pairs.paymentCredits.has(row.id))
        )
        .sort(
            (a: SurplusTransaction, b: SurplusTransaction): number =>
                a.date.localeCompare(b.date) || Number(isPayment(a)) - Number(isPayment(b)) || a.id.localeCompare(b.id)
        );
}

function duesOf(
    events: readonly SurplusTransaction[],
    cards: ReadonlyMap<string, Card>,
    pairs: TransactionPairs
): ReadonlyMap<string, Due> {
    const dues: Map<string, Due> = new Map();
    for (const row of events) {
        const own: Card | undefined = cards.get(row.accountId);
        if (own !== undefined && !pairs.cardCredits.has(row.id)) {
            own.changes.set(row.date, (own.changes.get(row.date) ?? 0) - row.amountMinor);
            continue;
        }
        const linked: Card | undefined = own ?? cards.get(pairs.paymentCredits.get(row.id)?.accountId ?? '');
        const pool: ReadonlySet<Card> = new Set(linked === undefined ? candidates(cards, row) : [linked]);
        dues.set(row.id, { date: row.date, amount: Math.abs(row.amountMinor), pool });
    }
    return dues;
}

function countedOf(ledger: Ledger, due: Due, settlement: Settlement | null, cards: Iterable<Card>): number {
    if (due.pool.size === 0 && ![...cards].some((card: Card): boolean => card.bank === undefined)) {
        return due.amount;
    }
    const unknown: number = settlement === null ? 0 : due.amount - settlement.card.debt + settlement.open;
    return pay(ledger, due.date, due.amount, unknown);
}

function paymentOf(row: SurplusTransaction, counted: number): CardPayment {
    return { month: monthOfDate(row.date), countedMinor: row.isCard ? 0 : 0 - counted, reason: null };
}

export function reconcileCardPayments(rows: readonly SurplusTransaction[], pairs: TransactionPairs): ReadonlyMap<string, CardPayment> {
    const cards: Map<string, Card> = cardsOf(rows);
    const events: readonly SurplusTransaction[] = eventsOf(rows, pairs);
    const dues: ReadonlyMap<string, Due> = duesOf(events, cards, pairs);
    const later: Due[] = [...dues.values()];
    const ledger: Ledger = { debt: 0, refunds: new Map() };
    const results: Map<string, CardPayment> = new Map();
    for (const row of events) {
        const due: Due | undefined = dues.get(row.id);
        if (due === undefined) {
            post(ledger, cards.get(row.accountId), row);
            continue;
        }
        later.shift();
        const settlement: Settlement | null = settlementOf(due, later);
        const counted: number = countedOf(ledger, due, settlement, cards.values());
        const payment: CardPayment = paymentOf(row, counted);
        explain(due, settlement, payment);
        results.set(row.id, payment);
    }
    return results;
}
