import { describe, expect, it } from 'vitest';
import { Cycle, filesOf, generator, imported, line } from '../../../../test/support/card-statement';
import { COMPLETE, payment, row } from '../../../../test/support/surplus-transaction';
import { DateUtil } from '../../../shared/utils/date.util';
import { monthOfDate } from './month';
import { calculateSurplus } from './monthly-surplus';
import { SurplusTransaction } from './monthly-surplus.types';

const SEED = 39_501;
const SAMPLES = 48;
const CREDIT_TEXTS = [
    'PAGAMENTO EFETUADO',
    'PAGTO COBRANCA',
    'PGTO DEBITO CONTA',
    'PAGAMENTO ONLINE',
    'PAGAMENTO EM CONTA',
    'INCLUSAO DE PAGAMENTO',
    'PAGAMENTO RECEBIDO'
];
const shift = (date: string, days: number): string => DateUtil.shiftIsoDate(date, days);

type Start = 'limpo' | 'fatura anterior' | 'banco recente';
const BANK_START = '2026-03-01';

interface Card {
    bank: string;
    last4: string | null;
    credits: boolean;
    named: boolean;
    unknown: boolean;
}

interface Statement {
    rows: SurplusTransaction[];
    truth: Map<string, number>;
    omitted: number;
}

function debits(card: Card, date: string, parts: number[], cycle: number): SurplusTransaction[] {
    const bank = card.named ? ' ' + card.bank.toUpperCase() : '';
    const final = card.last4 !== null && cycle % 2 === 0 ? ' FINAL ' + card.last4 : '';
    const description = 'PAGAMENTO FATURA' + bank + final;
    return parts.map((amount, index) => ({
        ...payment(amount, shift(date, index + 1 - parts.length), [card.bank, cycle, index].join('-')),
        description,
        normalizedDescription: description
    }));
}

function statement(seed: number, card: Card, missing: ReadonlySet<number>, start: Start, closingFrom: number): Statement {
    const truth = new Map<string, number>();
    const charge = (date: string, label: string, cost: number, purchaseDate = date): string => {
        const month = monthOfDate(purchaseDate);
        truth.set(month, (truth.get(month) ?? 0) + cost);
        return line(date, label, cost);
    };
    const random = generator(seed);
    const day = closingFrom + random(9);
    const installment = 2_000 + random(8_000);
    let carried = 0;
    let opening: { lines: string[]; cost: number } = { lines: [], cost: 0 };
    const before = generator(seed + 7);
    const prior = start === 'limpo' ? 0 : 50_000 + before(150_000);
    const earlier: SurplusTransaction[] = [];
    if (prior > 0) {
        const close = new Date(Date.UTC(2025, 11, day)).toISOString().slice(0, 10);
        const days = 5 + before(8);
        const prices = Array.from({ length: days }, () => 100 + before(5_000));
        earlier.push(...debits(card, shift(close, days + before(7) - 3), [prior], 9));
        opening = {
            lines: prices.map((price, index) => charge(shift(close, index + 1), 'Mercado ' + card.bank, price)),
            cost: prices.reduce((sum, price) => sum + price, 0)
        };
        const paidAt = earlier[0]?.date ?? close;
        truth.set(monthOfDate(paidAt), (truth.get(monthOfDate(paidAt)) ?? 0) + prior);
        if (card.credits) {
            opening.lines.push(line(shift(paidAt, before(5)), 'PAGAMENTO RECEBIDO', -prior));
        }
    }
    const cycles = Array.from({ length: 6 }, (_, i): Cycle => {
        const close = new Date(Date.UTC(2026, i, day)).toISOString().slice(0, 10);
        const days = 5 + ((seed + 3 * i) % 8);
        const delay = random(7) - 3;
        const shop = 3_000 + random(15_000);
        const refund = 100 + random(2_000);
        const last = 500 + random(120_000);
        const cost = opening.cost + installment + shop - refund + last;
        const lines = [
            ...opening.lines,
            charge(shift(close, -14), `Curso parcela ${String(i + 1)}/6`, installment),
            charge(shift(close, -3), 'Loja ' + card.bank, shop),
            charge(shift(close, -1), 'Estorno Loja ' + card.bank, -refund),
            charge(close, 'Oficina', last)
        ];
        const balance = carried + cost;
        const paid = i % 3 === 1 ? Math.floor(balance * 0.15) : balance;
        carried = balance - paid;
        const first = 1 + random(paid - 1);
        const parts = i % 3 === 0 ? [first, paid - first] : [paid];
        const payments = debits(card, shift(close, days + delay), parts, i);
        const prices = Array.from({ length: days }, () => 100 + random(5_000));
        opening = {
            lines: prices.map((price, index) => charge(shift(close, index + 1), 'Mercado ' + card.bank, price)),
            cost: prices.reduce((sum, price) => sum + price, 0)
        };
        if ((seed + i) % 3 === 0) {
            const returned = prices[0] ?? 0;
            opening.lines.push(charge(shift(close, 2), 'Estorno Mercado ' + card.bank, -returned, shift(close, 1)));
            opening.cost -= returned;
        }
        if (card.credits) {
            const text = CREDIT_TEXTS[(seed + i) % CREDIT_TEXTS.length] ?? 'PAGAMENTO RECEBIDO';
            opening.lines.push(...payments.map((part) => line(shift(part.date, random(5)), text, part.amountMinor)));
        }
        return { lines, payments, cost };
    });
    const absent = missing.size === cycles.length;
    const files = filesOf(
        cycles.filter((_, index) => !missing.has(index)),
        Math.floor(seed / 3) % 3
    );
    const purchases = absent ? [] : imported([...files, opening.lines], card.bank, card.last4);
    return {
        rows: [
            ...purchases.map((item) => (card.unknown ? { ...item, institutionName: null } : item)),
            ...[...earlier, ...cycles.flatMap((cycle) => cycle.payments)].filter(
                (item) => start !== 'banco recente' || item.date >= BANK_START
            )
        ],
        truth,
        omitted: cycles.reduce((sum, cycle, index) => sum + (missing.has(index) ? cycle.cost : 0), prior + (absent ? opening.cost : 0))
    };
}

function missingCycles(seed: number, index: number, count: number, closingFrom: number): ReadonlySet<number> {
    if (closingFrom === 20) {
        return new Set(index === seed % count ? [1 + (seed % 5)] : []);
    }
    let missing = index === 0 ? 1 + (seed % 3) : Math.floor(seed / 8) % 4;
    if (seed % 4 <= 1) {
        missing = index === count - 1 ? 6 : 0;
    }
    return new Set(Array.from({ length: missing }, (_, i) => i));
}

function statements(seed: number, count: number, gaps: boolean, start: Start, closingFrom: number): Statement[] {
    const named = seed % 2 === 0;
    const cards: Card[] = [
        { bank: 'Nubank', last4: null, credits: seed % 4 < 2, named, unknown: seed % 5 === 0 },
        { bank: 'Inter', last4: '4321', credits: seed % 8 < 4, named, unknown: seed % 7 === 0 },
        { bank: 'Itau', last4: '5678', credits: seed % 3 === 0, named, unknown: seed % 11 === 0 }
    ];
    return cards.slice(0, count).map((card, index) => {
        const missing = gaps ? missingCycles(seed, index, count, closingFrom) : new Set<number>();
        return statement(seed + 997 * index, card, missing, start, closingFrom);
    });
}

function measure(seed: number, cards: number, gaps: boolean, start: Start, closingFrom: number) {
    const data = statements(seed, cards, gaps, start, closingFrom);
    const rows = data.flatMap((account) => account.rows);
    const purchases = data.flatMap((account) => [...account.truth.keys()]);
    const debited = rows.filter((item) => !item.isCard).map((item) => monthOfDate(item.date));
    const months = [...new Set([...purchases, ...debited])]
        .filter((month) => start !== 'banco recente' || month >= monthOfDate(BANK_START))
        .toSorted();
    const salaries = months.map((month) => row('salary' + month, month + '-05', 500_000, { categoryKind: 'income' }));
    const ledger = [...rows, ...salaries];
    const ids: string[] = [];
    let certain = 0;
    let ambiguous = 0;
    let unknown = 0;
    const deviations = months.map((month) => {
        const truth = data.reduce((sum, account) => sum + (account.truth.get(month) ?? 0), 0);
        const result = calculateSurplus(month, ledger, COMPLETE);
        const entries = result.entries.filter((item) => item.kind !== 'income');
        ids.push(...entries.map((item) => item.transactionId));
        unknown += result.undetailedCardMinor;
        const deviation = result.expensesMinor - truth;
        const context = JSON.stringify({ seed, cards, gaps, start, closingFrom, month, truth, deviation, reasons: result.reasons });
        const payments = entries.filter((item) => item.kind === 'card_payment');
        expect(result.undetailedCardMinor, context).toBe(payments.reduce((sum, item) => sum - item.countedMinor, 0));
        if (payments.some((item) => item.cardIssue === 'ambiguous_card_payment')) {
            ambiguous++;
            expect(result.reasons, context).toContain('ambiguous_card_payment');
        }
        expect(result.status, context).toBe(result.reasons.length > 0 ? 'partial' : 'certain');
        if (result.status === 'certain') {
            certain++;
            expect(result.undetailedCardMinor, context).toBe(0);
        }
        if ((!gaps && start === 'limpo') || result.status === 'certain') {
            expect(deviation, context).toBe(0);
        }
        return { seed, month, deviation };
    });
    const expected = rows.filter((item) => !item.isCard || !CREDIT_TEXTS.includes(item.description));
    const context = JSON.stringify({ seed, cards, gaps, start, closingFrom });
    const total = deviations.reduce((sum, item) => sum + item.deviation, 0);
    if (start === 'banco recente') {
        return { seed, deviations, total, certain, ambiguous };
    }
    expect(ids.toSorted(), context).toEqual(expected.map((item) => item.id).toSorted());
    expect(total, context).toBe(unknown - data.reduce((sum, account) => sum + account.omitted, 0));
    if (!gaps && start === 'limpo') {
        expect(total, context).toBe(0);
    }
    return { seed, deviations, total, certain, ambiguous };
}

describe.each([4, 20])('gasto mensal em seis ciclos e uma fatura aberta, fechamento a partir do dia %i', (closingFrom) => {
    it.each<[number, boolean, Start]>([
        [1, false, 'limpo'],
        [1, true, 'limpo'],
        [2, false, 'limpo'],
        [2, true, 'limpo'],
        [3, false, 'limpo'],
        [3, true, 'limpo'],
        [1, false, 'fatura anterior'],
        [2, false, 'fatura anterior'],
        [3, false, 'fatura anterior'],
        [1, false, 'banco recente'],
        [2, false, 'banco recente'],
        [3, false, 'banco recente']
    ])(
        '%i cartão(ões) na mesma conta, com faturas ausentes = %s, começo = %s',
        (cards, gaps, start) => {
            const results = Array.from({ length: SAMPLES }, (_, i) => measure(SEED + i, cards, gaps, start, closingFrom));
            const months = results.flatMap((result) => result.deviations);
            const certain = results.reduce((sum, result) => sum + result.certain, 0);
            const worstLess = months.reduce((a, b) => (a.deviation <= b.deviation ? a : b));
            const worstMore = months.reduce((a, b) => (a.deviation >= b.deviation ? a : b));
            const totals = results.map(({ seed, total }) => ({ seed, total }));
            const less = totals.reduce((a, b) => (a.total <= b.total ? a : b));
            const more = totals.reduce((a, b) => (a.total >= b.total ? a : b));
            const exact = totals.filter((item) => item.total === 0).length;
            const wrong = months.filter((item) => item.deviation !== 0).length;
            const stats = {
                cards,
                gaps,
                start,
                closingFrom,
                wrong,
                cases: results.length,
                exact,
                months: months.length,
                certain,
                worstLess,
                worstMore,
                less,
                more
            };
            process.stdout.write(`Simulação de faturas em centavos ${JSON.stringify(stats)}\n`);
            if (cards === 2 && !gaps && start === 'limpo') {
                expect(results.some((result) => result.ambiguous > 0)).toBe(true);
            }
        },
        30_000
    );
});
