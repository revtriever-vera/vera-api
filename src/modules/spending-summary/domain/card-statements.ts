import { DateUtil } from '../../../shared/utils/date.util';
import { bankMention } from '../../issuers/services/bank-mention';
import { PAYMENT_DAYS, PaymentCredits } from '../../recurring/services/transaction-pairs';
import { CardIssue, SurplusTransaction } from './monthly-surplus.types';

const CLOSE_DAYS: number = 7;
const ADVANCE_DAYS: number = 15;
export const CARD_LOOKAHEAD_DAYS: number = ADVANCE_DAYS + PAYMENT_DAYS;
const LAST_FOUR: RegExp = /(?:\bFINAL\b|\bCART[AÃ]O\b|\*{2,4})[ :#-]*(\d{4})\b(?![./-]\d)/i;

export interface CardPayment {
    readonly countedMinor: number;
    readonly reason: CardIssue | null;
}

interface PriorPayment {
    readonly id: string;
    readonly date: string;
    readonly amount: number;
    readonly requireExact: boolean;
}

interface Card {
    readonly last4: string | null;
    readonly bank: string | undefined;
    readonly purchases: Map<string, number>;
    debt: number;
    previous?: PriorPayment;
}

function cardsOf(rows: readonly SurplusTransaction[]): Map<string, Card> {
    const cards: Map<string, Card> = new Map();
    for (const row of rows) {
        if (row.isCard && !cards.has(row.accountId)) {
            cards.set(row.accountId, {
                last4: row.numberLast4,
                bank: bankMention(row.institutionName ?? ''),
                purchases: new Map(),
                debt: 0
            });
        }
    }
    return cards;
}

function candidates(cards: ReadonlyMap<string, Card>, payment: SurplusTransaction, credit: string | undefined): Card[] {
    if (credit !== undefined) {
        const linked: Card | undefined = cards.get(credit);
        return linked === undefined ? [] : [linked];
    }
    const text: string = payment.description.replace(/\bCART[AÃ]O\s+(?:19|20)\d{2}\b/gi, ' ');
    const last4: string | undefined = LAST_FOUR.exec(text)?.[1];
    let pool: Card[] = [...cards.values()];
    if (last4 !== undefined) {
        const known: Card[] = pool.filter((card: Card): boolean => card.last4 === last4);
        pool = known.length > 0 ? known : pool.filter((card: Card): boolean => card.last4 === null);
    }
    const bank: string | undefined = bankMention(payment.normalizedDescription) ?? bankMention(payment.description);
    return bank === undefined ? pool : pool.filter((card: Card): boolean => card.bank === bank);
}

function available(card: Card, date: string, amount: number): number {
    let debt: number = card.debt;
    for (let offset: number = 0; offset < CLOSE_DAYS && debt !== amount; offset++) {
        debt -= card.purchases.get(DateUtil.shiftIsoDate(date, -offset)) ?? 0;
    }
    return Math.max(0, debt);
}

function post(card: Card, row: SurplusTransaction): void {
    if (row.categoryKey === 'card_payment') {
        card.debt -= Math.min(row.amountMinor, available(card, row.date, row.amountMinor));
        return;
    }
    card.debt -= row.amountMinor;
    if (row.amountMinor < 0) {
        card.purchases.set(row.date, (card.purchases.get(row.date) ?? 0) - row.amountMinor);
    }
}

interface Offer {
    readonly card: Card;
    readonly total: number;
    readonly prior: number;
}

function offer(card: Card, payment: SurplusTransaction, results: ReadonlyMap<string, CardPayment>): Offer {
    const amount: number = -payment.amountMinor;
    const previous: PriorPayment | undefined = card.previous;
    if (
        previous !== undefined &&
        previous.date >= DateUtil.shiftIsoDate(payment.date, -ADVANCE_DAYS) &&
        results.get(previous.id)?.countedMinor !== 0
    ) {
        const combined: number = previous.amount + amount;
        const total: number = available(card, payment.date, combined);
        const recent: boolean = previous.date >= DateUtil.shiftIsoDate(payment.date, -CLOSE_DAYS);
        if (total === combined || (recent && !previous.requireExact && total >= previous.amount)) {
            return { card, total: total - previous.amount, prior: previous.amount };
        }
    }
    return { card, total: available(card, payment.date, amount), prior: 0 };
}

function byDate(a: SurplusTransaction, b: SurplusTransaction): number {
    return a.date.localeCompare(b.date) || Number(b.isCard) - Number(a.isCard) || a.id.localeCompare(b.id);
}

function applyPayment(selected: Offer, payment: SurplusTransaction, linked: boolean, results: Map<string, CardPayment>): void {
    const { card, total, prior }: Offer = selected;
    if (prior > 0 && card.previous !== undefined) {
        results.set(card.previous.id, { countedMinor: 0, reason: null });
    }
    const covered: number = Math.min(-payment.amountMinor, total);
    const countedMinor: number = payment.amountMinor + covered;
    card.debt -= covered + prior;
    card.previous = undefined;
    if (countedMinor < 0 && (linked || card.debt >= -countedMinor)) {
        card.previous = { id: payment.id, date: payment.date, amount: -countedMinor, requireExact: card.debt < -countedMinor };
    }
    const issue: CardIssue = covered > 0 ? 'card_total_mismatch' : 'missing_card_statement';
    results.set(payment.id, { countedMinor, reason: countedMinor === 0 ? null : issue });
}

function pay(cards: readonly Card[], payment: SurplusTransaction, linked: boolean, results: Map<string, CardPayment>): void {
    const offers: Offer[] = cards.map((card: Card): Offer => offer(card, payment, results));
    const exact: Offer[] = offers.filter((item: Offer): boolean => item.total === -payment.amountMinor);
    const matches: Offer[] = offers.length === 1 ? offers : exact;
    if (matches.length === 1 && matches[0] !== undefined) {
        applyPayment(matches[0], payment, linked, results);
        return;
    }
    for (const card of cards) {
        if (card.debt >= -payment.amountMinor) {
            card.previous = { id: payment.id, date: payment.date, amount: -payment.amountMinor, requireExact: true };
        }
    }
    results.set(payment.id, { countedMinor: payment.amountMinor, reason: 'missing_card_statement' });
}

function eventsOf(rows: readonly SurplusTransaction[], credits: PaymentCredits): SurplusTransaction[] {
    const paired: Set<string> = new Set(Array.from(credits.values(), ({ id }: { id: string }): string => id));
    return rows
        .filter((row: SurplusTransaction): boolean =>
            row.isCard ? !paired.has(row.id) : row.amountMinor < 0 && (row.categoryKey === 'card_payment' || credits.has(row.id))
        )
        .sort(byDate);
}

export function reconcileCardPayments(rows: readonly SurplusTransaction[], credits: PaymentCredits): ReadonlyMap<string, CardPayment> {
    const cards: Map<string, Card> = cardsOf(rows);
    const results: Map<string, CardPayment> = new Map();
    for (const row of eventsOf(rows, credits)) {
        const card: Card | undefined = cards.get(row.accountId);
        if (card !== undefined) {
            post(card, row);
            continue;
        }
        const credit: string | undefined = credits.get(row.id)?.accountId;
        pay(candidates(cards, row, credit), row, credit !== undefined, results);
    }
    return results;
}
