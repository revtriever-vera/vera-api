import { DateUtil } from '../../../shared/utils/date.util';
import { bankMention } from '../../issuers/services/bank-mention';
import { PAYMENT_DAYS, PaymentCredits } from '../../recurring/services/transaction-pairs';
import { CardIssue, SurplusTransaction } from './monthly-surplus.types';

const CLOSE_DAYS: number = 7;
const MAX_CLOSE_DAYS: number = 15;
const ADVANCE_DAYS: number = 15;
const NEXT_STATEMENT_DAYS: number = 31 + MAX_CLOSE_DAYS;
export const CARD_LOOKAHEAD_DAYS: number = NEXT_STATEMENT_DAYS + PAYMENT_DAYS;
const LAST_FOUR: RegExp = /(?:\bFINAL\b|\bCART[AÃ]O\b|\*{2,4})[ :#-]*(\d{4})\b(?![./-]\d)/i;

export interface CardPayment {
    readonly countedMinor: number;
    readonly reason: CardIssue | null;
}

interface Share {
    readonly limit: number;
    amount: number;
}

interface PaymentClaim {
    readonly id: string;
    readonly amount: number;
    shares: Map<Card, Share>;
}

interface Pending {
    readonly claim: PaymentClaim;
    readonly date: string;
    readonly amount: number;
    readonly advance: boolean;
    settled: boolean;
}

interface Card {
    readonly last4: string | null;
    readonly bank: string | undefined;
    readonly purchases: Map<string, number>;
    debt: number;
    unsettledSince?: string;
    matched: number;
    allocated: number;
    pending: Pending[];
    statement?: { readonly date: string; readonly limit: number };
}

function cardsOf(rows: readonly SurplusTransaction[]): Map<string, Card> {
    const cards: Map<string, Card> = new Map();
    for (const row of rows) {
        if (row.isCard && !cards.has(row.accountId)) {
            cards.set(row.accountId, {
                last4: row.numberLast4,
                bank: bankMention(row.institutionName ?? ''),
                purchases: new Map(),
                debt: 0,
                matched: 0,
                allocated: 0,
                pending: []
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
    const carried: boolean = card.unsettledSince !== undefined && card.unsettledSince < DateUtil.shiftIsoDate(date, -MAX_CLOSE_DAYS);
    const reserve: number = carried ? MAX_CLOSE_DAYS : CLOSE_DAYS;
    let debt: number = card.debt;
    let estimate: number = 0;
    for (let offset: number = 0; offset < MAX_CLOSE_DAYS && debt !== amount; offset++) {
        debt -= card.purchases.get(DateUtil.shiftIsoDate(date, -offset)) ?? 0;
        if (offset + 1 === reserve) {
            estimate = Math.max(0, debt);
        }
    }
    return debt === amount ? amount : estimate;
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
    readonly prior?: Pending;
}

function offer(card: Card, payment: SurplusTransaction): Offer {
    const amount: number = -payment.amountMinor;
    const since: string = DateUtil.shiftIsoDate(payment.date, -NEXT_STATEMENT_DAYS);
    card.pending = card.pending.filter((item: Pending): boolean => !item.settled && item.date >= since);
    for (const prior of card.pending) {
        if (prior.advance && prior.date < DateUtil.shiftIsoDate(payment.date, -ADVANCE_DAYS)) {
            continue;
        }
        const combined: number = prior.amount + amount;
        const total: number = available(card, payment.date, combined);
        const recent: boolean = prior.date >= DateUtil.shiftIsoDate(payment.date, -CLOSE_DAYS);
        if (total === combined || (recent && !prior.advance && prior.claim.shares.size === 1 && total >= prior.amount)) {
            return { card, total: total - prior.amount, prior };
        }
    }
    return { card, total: available(card, payment.date, amount) };
}

function byDate(a: SurplusTransaction, b: SurplusTransaction): number {
    return a.date.localeCompare(b.date) || Number(b.isCard) - Number(a.isCard) || a.id.localeCompare(b.id);
}

function settlePrior(card: Card, prior: Pending): void {
    prior.settled = true;
    card.debt -= prior.amount;
    card.matched += prior.amount;
    const others: Map<Card, Share> = prior.claim.shares;
    const limit: number = Math.max(card.matched, others.get(card)?.limit ?? 0);
    others.delete(card);
    prior.claim.shares = new Map<Card, Share>([[card, { limit, amount: 0 }], ...others]);
}

function applyPayment(selected: Offer, claim: PaymentClaim, date: string, linked: boolean): void {
    const { card, total, prior }: Offer = selected;
    if (prior !== undefined) {
        settlePrior(card, prior);
    }
    card.statement = { date, limit: card.matched + total };
    claim.shares.set(card, { limit: card.statement.limit, amount: 0 });
    const covered: number = Math.min(claim.amount, total);
    const remaining: number = claim.amount - covered;
    card.unsettledSince = total === claim.amount ? undefined : (card.unsettledSince ?? date);
    card.debt -= covered;
    card.matched += covered;
    if (remaining > 0 && (linked || card.debt >= remaining)) {
        card.pending.push({ claim, date, amount: remaining, advance: card.debt < remaining, settled: false });
    }
}

function poolPayment(offers: readonly Offer[], claim: PaymentClaim, date: string): void {
    const pending: Pending = { claim, date, amount: claim.amount, advance: false, settled: false };
    const since: string = DateUtil.shiftIsoDate(date, -MAX_CLOSE_DAYS);
    const byPending: Offer[] = offers.toSorted((a: Offer, b: Offer): number => a.card.pending.length - b.card.pending.length);
    for (const { card, total, prior } of byPending) {
        const limit: number = card.matched + total + (prior?.amount ?? 0);
        if (card.statement === undefined || card.statement.date < since) {
            card.statement = { date, limit };
        }
        claim.shares.set(card, { limit: Math.min(limit, card.statement.limit), amount: 0 });
        card.unsettledSince ??= date;
        if (card.debt >= claim.amount) {
            card.pending.push(pending);
        }
    }
}

function pay(cards: readonly Card[], payment: SurplusTransaction, linked: boolean): PaymentClaim {
    const amount: number = -payment.amountMinor;
    const offers: Offer[] = cards.map((card: Card): Offer => offer(card, payment));
    const matches: Offer[] = offers.length === 1 ? offers : offers.filter((item: Offer): boolean => item.total === amount);
    const selected: Offer | undefined = matches.length === 1 ? matches[0] : undefined;
    const claim: PaymentClaim = { id: payment.id, amount, shares: new Map() };
    if (selected === undefined) {
        poolPayment(offers, claim, payment.date);
        return claim;
    }
    applyPayment(selected, claim, payment.date, linked);
    return claim;
}

interface HistoricalBalance {
    allocatedAtDate: number;
    availableSince: number;
}

function assign(card: Card, share: Share, amount: number): void {
    card.allocated += amount;
    share.amount += amount;
}

function reassign(claim: PaymentClaim, from: Card, shortage: number, balances: Map<Card, HistoricalBalance>): number {
    const source: Share | undefined = claim.shares.get(from);
    for (const [card, share] of claim.shares) {
        if (card === from) {
            continue;
        }
        const balance: HistoricalBalance = balances.get(card) ?? { allocatedAtDate: card.allocated, availableSince: Infinity };
        balance.availableSince = Math.min(balance.availableSince, share.limit - balance.allocatedAtDate);
        balance.allocatedAtDate -= share.amount;
        balances.set(card, balance);
        if (source === undefined || source.amount === 0 || balance.availableSince <= 0) {
            continue;
        }
        const moved: number = Math.min(shortage, source.amount, balance.availableSince);
        assign(from, source, -moved);
        assign(card, share, moved);
        balance.availableSince -= moved;
        shortage -= moved;
    }
    return shortage;
}

function freeBalance(card: Card, shortage: number, history: readonly PaymentClaim[]): void {
    const balances: Map<Card, HistoricalBalance> = new Map();
    for (const claim of history.toReversed()) {
        shortage = reassign(claim, card, shortage, balances);
        if (shortage === 0) {
            return;
        }
    }
}

function allocate(claim: PaymentClaim, history: readonly PaymentClaim[]): CardPayment {
    let remaining: number = claim.amount;
    for (const [card, share] of claim.shares) {
        const shortage: number = remaining + card.allocated - share.limit;
        if (shortage > 0 && card.allocated > 0) {
            freeBalance(card, shortage, history);
        }
        assign(card, share, Math.min(remaining, Math.max(0, share.limit - card.allocated)));
        remaining -= share.amount;
        if (remaining === 0) {
            break;
        }
    }
    if (claim.shares.size > 1) {
        return { countedMinor: 0 - remaining, reason: 'ambiguous_card_payment' };
    }
    const issue: CardIssue = remaining === claim.amount ? 'missing_card_statement' : 'card_total_mismatch';
    return { countedMinor: 0 - remaining, reason: remaining === 0 ? null : issue };
}

function allocatePayments(claims: readonly PaymentClaim[]): ReadonlyMap<string, CardPayment> {
    const results: Map<string, CardPayment> = new Map();
    const history: PaymentClaim[] = [];
    for (const claim of claims) {
        if (claim.shares.size > 1 || history.length > 0) {
            history.push(claim);
        }
        results.set(claim.id, allocate(claim, history));
    }
    return results;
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
    const claims: PaymentClaim[] = [];
    for (const row of eventsOf(rows, credits)) {
        const card: Card | undefined = cards.get(row.accountId);
        if (card !== undefined) {
            post(card, row);
            continue;
        }
        const credit: string | undefined = credits.get(row.id)?.accountId;
        claims.push(pay(candidates(cards, row, credit), row, credit !== undefined));
    }
    return allocatePayments(claims);
}
