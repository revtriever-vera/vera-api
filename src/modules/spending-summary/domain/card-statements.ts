import { DateUtil } from '../../../shared/utils/date.util';
import { bankMention } from '../../issuers/services/bank-mention';
import { TransactionPairs } from '../../recurring/services/transaction-pairs';
import { CardIssue, SurplusTransaction } from './monthly-surplus.types';

const CUT_DAYS: number = 15;
export const CARD_HISTORY_DAYS: number = 45;
const LAST_FOUR: RegExp = /(?:\bFINAL\b|\bCART[AÃ]O\b|\*{2,4})[ :#-]*(\d{4})\b(?![./-]\d)/gi;

export interface CardPayment {
    readonly date: string;
    readonly countedMinor: number;
    reason: CardIssue | null;
}

interface Card {
    readonly last4: string | null;
    readonly bank: string | undefined;
    readonly changes: Map<string, number>;
    readonly unexplained: CardPayment[];
    mayHavePriorDebt: boolean;
    debt: number;
}

interface Ledger {
    debt: number;
    readonly refunds: Map<string, number>;
}

interface Due {
    readonly date: string;
    readonly amount: number;
    readonly pool: readonly Card[];
    spentAfter: number;
    next?: Due;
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
                mayHavePriorDebt: false,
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

function matchingCuts(cuts: ReadonlySet<number>, change: number, recent: ReadonlySet<number>): Set<number> {
    const matches: Set<number> = new Set();
    for (const open of cuts) {
        if (recent.has(open + change)) {
            matches.add(open);
        }
    }
    return matches;
}

function provenCut(card: Card, due: Due, recent: ReadonlySet<number>, rest: number): number | undefined {
    const limit: string = DateUtil.shiftIsoDate(due.date, CARD_HISTORY_DAYS);
    let cuts: ReadonlySet<number> = recent;
    let change: number = 0;
    let current: Due = due;
    let open: number | undefined;
    while (current.next !== undefined && (open !== undefined || current.next.date <= limit)) {
        change += current.spentAfter - current.next.amount;
        current = current.next;
        const balances: ReadonlySet<number> = spentBefore(card, current.date);
        if ((current.date <= limit || !card.mayHavePriorDebt) && balances.has(rest + change)) {
            return undefined;
        }
        const matches: Set<number> = matchingCuts(current.date <= limit ? recent : cuts, change, balances);
        if (matches.size > 0) {
            cuts = matches;
            open = cuts.values().next().value;
        }
    }
    return open;
}

function settle(card: Card, due: Due): Settlement | null {
    const recent: ReadonlySet<number> = spentBefore(card, due.date);
    const rest: number = card.debt - due.amount;
    if (recent.has(rest)) {
        return { card, open: rest, exact: true };
    }
    const open: number | undefined = provenCut(card, due, recent, rest);
    return open === undefined ? null : { card, open, exact: false };
}

function settlementOf(due: Due): Settlement | null {
    const found: Settlement[] = due.pool
        .map((card: Card): Settlement | null => settle(card, due))
        .filter((item: Settlement | null): item is Settlement => item !== null);
    return found.length === 1 ? (found[0] ?? null) : null;
}

function reasonOf(due: Due, payment: CardPayment): CardIssue {
    return payment.countedMinor === -due.amount ? 'missing_card_statement' : 'card_total_mismatch';
}

function settleCard(card: Card, due: Due, settlement: Settlement | null, payment: CardPayment): void {
    const explained: boolean = payment.countedMinor === 0;
    const rest: number = card.debt - due.amount;
    card.debt = settlement === null ? Math.max(0, rest) : settlement.open;
    if (explained && settlement?.exact === true) {
        for (const prior of card.unexplained.splice(0)) {
            prior.reason = null;
        }
        return;
    }
    payment.reason = reasonOf(due, payment);
    if (explained && settlement === null && rest >= 0) {
        card.unexplained.push(payment);
        return;
    }
    card.unexplained.length = 0;
}

function explain(due: Due, settlement: Settlement | null, payment: CardPayment): void {
    const card: Card | undefined = settlement?.card ?? (due.pool.length === 1 ? due.pool[0] : undefined);
    if (card !== undefined) {
        settleCard(card, due, settlement, payment);
        return;
    }
    payment.reason = due.pool.length === 0 ? 'missing_card_statement' : 'ambiguous_card_payment';
}

function firstBankDate(rows: readonly SurplusTransaction[]): string {
    let first: string | undefined;
    for (const row of rows) {
        if (!row.isCard && (first === undefined || row.date < first)) {
            first = row.date;
        }
    }
    return first ?? '';
}

function eventsOf(rows: readonly SurplusTransaction[], pairs: TransactionPairs, firstBank: string): SurplusTransaction[] {
    const paired: Set<string> = new Set(Array.from(pairs.paymentCredits.values(), ({ id }: { id: string }): string => id));
    const since: string = firstBank === '' ? '' : DateUtil.shiftIsoDate(firstBank, -CARD_HISTORY_DAYS);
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

function linkPayment(previous: Map<Card, Due>, due: Due): void {
    const card: Card | undefined = due.pool.length === 1 ? due.pool[0] : undefined;
    if (card === undefined) {
        return;
    }
    const prior: Due | undefined = previous.get(card);
    if (prior !== undefined) {
        prior.next = due;
    }
    previous.set(card, due);
}

function recordChange(card: Card, row: SurplusTransaction, prior: Due | undefined, firstBank: string): void {
    card.mayHavePriorDebt ||= row.date < firstBank && row.amountMinor < 0;
    card.changes.set(row.date, (card.changes.get(row.date) ?? 0) - row.amountMinor);
    if (prior !== undefined) {
        prior.spentAfter -= row.amountMinor;
    }
}

function duesOf(
    events: readonly SurplusTransaction[],
    cards: ReadonlyMap<string, Card>,
    pairs: TransactionPairs,
    firstBank: string
): ReadonlyMap<string, Due> {
    const dues: Map<string, Due> = new Map();
    const previous: Map<Card, Due> = new Map();
    for (const row of events) {
        const own: Card | undefined = cards.get(row.accountId);
        if (own !== undefined && !pairs.cardCredits.has(row.id)) {
            recordChange(own, row, previous.get(own), firstBank);
            continue;
        }
        const linked: Card | undefined = own ?? cards.get(pairs.paymentCredits.get(row.id)?.accountId ?? '');
        const pool: Card[] = linked === undefined ? candidates(cards, row) : [linked];
        const due: Due = { date: row.date, amount: Math.abs(row.amountMinor), pool, spentAfter: 0 };
        linkPayment(previous, due);
        dues.set(row.id, due);
    }
    return dues;
}

function countedOf(ledger: Ledger, due: Due, settlement: Settlement | null, cards: Iterable<Card>): number {
    if (due.pool.length === 0 && ![...cards].some((card: Card): boolean => card.bank === undefined)) {
        return due.amount;
    }
    const unknown: number = settlement === null ? 0 : due.amount - settlement.card.debt + settlement.open;
    if (settlement !== null && settlement.card.mayHavePriorDebt && unknown < 0) {
        ledger.debt += unknown;
    }
    ledger.debt += Math.max(0, unknown - due.amount);
    for (const card of due.pool) {
        card.mayHavePriorDebt = false;
    }
    return pay(ledger, due.date, due.amount, unknown);
}

function paymentOf(row: SurplusTransaction, counted: number): CardPayment {
    return { date: row.date, countedMinor: row.isCard ? 0 : 0 - counted, reason: null };
}

export function reconcileCardPayments(rows: readonly SurplusTransaction[], pairs: TransactionPairs): ReadonlyMap<string, CardPayment> {
    const cards: Map<string, Card> = cardsOf(rows);
    const firstBank: string = firstBankDate(rows);
    const events: readonly SurplusTransaction[] = eventsOf(rows, pairs, firstBank);
    const dues: ReadonlyMap<string, Due> = duesOf(events, cards, pairs, firstBank);
    const ledger: Ledger = { debt: 0, refunds: new Map() };
    const results: Map<string, CardPayment> = new Map();
    for (const row of events) {
        const due: Due | undefined = dues.get(row.id);
        if (due === undefined) {
            post(ledger, cards.get(row.accountId), row);
            continue;
        }
        const settlement: Settlement | null = settlementOf(due);
        const counted: number = countedOf(ledger, due, settlement, cards.values());
        const payment: CardPayment = paymentOf(row, counted);
        explain(due, settlement, payment);
        results.set(row.id, payment);
    }
    return results;
}
