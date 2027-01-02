import { DateUtil } from '../../../shared/utils/date.util';
import { bankMention } from '../../issuers/services/bank-mention';
import { TransactionPairs } from '../../recurring/services/transaction-pairs';
import { monthOfDate } from './month';
import { CardIssue, SurplusTransaction } from './monthly-surplus.types';

const CUT_DAYS: number = 15;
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
    return pool.filter((card: Card): boolean => card.last4 === final);
}

function post(ledger: Ledger, card: Card, row: SurplusTransaction): void {
    ledger.debt -= row.amountMinor;
    card.debt -= row.amountMinor;
    card.changes.set(row.date, (card.changes.get(row.date) ?? 0) - row.amountMinor);
    if (row.amountMinor > 0) {
        ledger.refunds.set(row.date, (ledger.refunds.get(row.date) ?? 0) + row.amountMinor);
    }
}

function pay(ledger: Ledger, date: string, amount: number): number {
    const since: string = DateUtil.shiftIsoDate(date, -CUT_DAYS);
    let credit: number = 0;
    for (const [day, refund] of ledger.refunds) {
        if (day < since) {
            ledger.refunds.delete(day);
            continue;
        }
        credit += refund;
    }
    const excess: number = Math.min(amount, Math.max(0, amount - ledger.debt - credit));
    ledger.debt -= amount - excess;
    return excess;
}

function closes(card: Card, date: string, amount: number): boolean {
    let debt: number = card.debt;
    for (let offset: number = 0; offset < CUT_DAYS && debt !== amount; offset++) {
        debt -= card.changes.get(DateUtil.shiftIsoDate(date, -offset)) ?? 0;
    }
    return debt === amount;
}

function applyToCard(card: Card, amount: number, payment: CardPayment, exact: boolean): void {
    card.debt -= amount;
    if (exact && payment.countedMinor === 0) {
        for (const prior of card.unexplained.splice(0)) {
            prior.reason = null;
        }
        return;
    }
    payment.reason = payment.countedMinor === -amount ? 'missing_card_statement' : 'card_total_mismatch';
    if (card.debt < 0 || payment.countedMinor !== 0) {
        card.debt = Math.max(0, card.debt);
        card.unexplained.length = 0;
        return;
    }
    card.unexplained.push(payment);
}

function explain(pool: readonly Card[], linked: Card | undefined, date: string, amount: number, payment: CardPayment): void {
    const options: readonly Card[] = linked === undefined ? pool : [linked];
    const exact: Card[] = options.filter((card: Card): boolean => closes(card, date, amount));
    const matches: readonly Card[] = options.length === 1 ? options : exact;
    if (matches.length === 1 && matches[0] !== undefined) {
        applyToCard(matches[0], amount, payment, exact.length === 1);
        return;
    }
    payment.reason = pool.length === 0 ? 'missing_card_statement' : 'ambiguous_card_payment';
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

export function reconcileCardPayments(rows: readonly SurplusTransaction[], pairs: TransactionPairs): ReadonlyMap<string, CardPayment> {
    const cards: Map<string, Card> = cardsOf(rows);
    const unknownBank: boolean = [...cards.values()].some((card: Card): boolean => card.bank === undefined);
    const ledger: Ledger = { debt: 0, refunds: new Map() };
    const results: Map<string, CardPayment> = new Map();
    for (const row of eventsOf(rows, pairs)) {
        const card: Card | undefined = cards.get(row.accountId);
        if (card !== undefined && !pairs.cardCredits.has(row.id)) {
            post(ledger, card, row);
            continue;
        }
        const pool: Card[] = card === undefined ? candidates(cards, row) : [card];
        const amount: number = Math.abs(row.amountMinor);
        const excess: number = pool.length === 0 && !unknownBank ? amount : pay(ledger, row.date, amount);
        const payment: CardPayment = { month: monthOfDate(row.date), countedMinor: row.isCard ? 0 : 0 - excess, reason: null };
        const linked: Card | undefined = cards.get(pairs.paymentCredits.get(row.id)?.accountId ?? row.accountId);
        explain(pool, linked, row.date, amount, payment);
        results.set(row.id, payment);
    }
    return results;
}
