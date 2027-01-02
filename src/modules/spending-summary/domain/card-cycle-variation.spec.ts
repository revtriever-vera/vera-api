import { describe, expect, it } from 'vitest';
import { Cycle, filesOf, generator, imported, line } from '../../../../test/support/card-statement';
import { COMPLETE, payment, row } from '../../../../test/support/surplus-transaction';
import { DateUtil } from '../../../shared/utils/date.util';
import { monthOfDate } from './month';
import { calculateSurplus } from './monthly-surplus';
import { SurplusTransaction } from './monthly-surplus.types';

const SEED = 39_501;
const SAMPLES = 180;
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

function statement(seed: number, card: Card, missing: number): Statement {
    const truth = new Map<string, number>();
    const charge = (date: string, label: string, cost: number): string => {
        const month = monthOfDate(date);
        truth.set(month, (truth.get(month) ?? 0) + cost);
        return line(date, label, cost);
    };
    const random = generator(seed);
    const day = 4 + random(9);
    const installment = 2_000 + random(8_000);
    let carried = 0;
    let opening: { lines: string[]; cost: number } = { lines: [], cost: 0 };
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
            opening.lines.push(charge(shift(close, 2), 'Estorno Mercado ' + card.bank, -returned));
            opening.cost -= returned;
        }
        if (card.credits) {
            const text = CREDIT_TEXTS[(seed + i) % CREDIT_TEXTS.length] ?? 'PAGAMENTO RECEBIDO';
            opening.lines.push(...payments.map((part) => line(shift(part.date, random(5)), text, part.amountMinor)));
        }
        return { lines, payments, cost };
    });
    const absent = missing === cycles.length;
    const files = filesOf(cycles.slice(missing), Math.floor(seed / 3) % 3);
    const purchases = absent ? [] : imported([...files, opening.lines], card.bank, card.last4);
    return {
        rows: [
            ...purchases.map((item) => (card.unknown ? { ...item, institutionName: null } : item)),
            ...cycles.flatMap((cycle) => cycle.payments)
        ],
        truth,
        omitted: cycles.slice(0, missing).reduce((sum, cycle) => sum + cycle.cost, absent ? opening.cost : 0)
    };
}

function statements(seed: number, count: number, gaps: boolean): Statement[] {
    const named = seed % 2 === 0;
    const cards: Card[] = [
        { bank: 'Nubank', last4: null, credits: seed % 4 < 2, named, unknown: seed % 5 === 0 },
        { bank: 'Inter', last4: '4321', credits: seed % 8 < 4, named, unknown: seed % 7 === 0 },
        { bank: 'Itau', last4: '5678', credits: seed % 3 === 0, named, unknown: seed % 11 === 0 }
    ];
    return cards.slice(0, count).map((card, index) => {
        let missing = index === 0 ? 1 + (seed % 3) : Math.floor(seed / 8) % 4;
        if (seed % 4 <= 1) {
            missing = index === count - 1 ? 6 : 0;
        }
        return statement(seed + 997 * index, card, gaps ? missing : 0);
    });
}

function measure(seed: number, cards: number, gaps: boolean) {
    const data = statements(seed, cards, gaps);
    const rows = data.flatMap((account) => account.rows);
    const months = [...new Set(data.flatMap((account) => [...account.truth.keys()]))].toSorted();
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
        const context = JSON.stringify({ seed, cards, gaps, month, truth, deviation, reasons: result.reasons });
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
        if (!gaps || result.status === 'certain') {
            expect(deviation, context).toBe(0);
        }
        return { seed, month, deviation };
    });
    const expected = rows.filter((item) => !item.isCard || !CREDIT_TEXTS.includes(item.description));
    const context = JSON.stringify({ seed, cards, gaps });
    expect(ids.toSorted(), context).toEqual(expected.map((item) => item.id).toSorted());
    const total = deviations.reduce((sum, item) => sum + item.deviation, 0);
    expect(total, context).toBe(unknown - data.reduce((sum, account) => sum + account.omitted, 0));
    if (!gaps) {
        expect(total, context).toBe(0);
    }
    return { seed, deviations, total, certain, ambiguous };
}

describe('gasto de cada mês em seis ciclos e uma fatura ainda aberta', () => {
    it.each<[number, boolean]>([
        [1, false],
        [1, true],
        [2, false],
        [2, true],
        [3, false],
        [3, true]
    ])('%i cartão(ões) na mesma conta, com faturas ausentes = %s', (cards, gaps) => {
        const results = Array.from({ length: SAMPLES }, (_, i) => measure(SEED + i, cards, gaps));
        const months = results.flatMap((result) => result.deviations);
        const certain = results.reduce((sum, result) => sum + result.certain, 0);
        const worstLess = months.reduce((a, b) => (a.deviation <= b.deviation ? a : b));
        const worstMore = months.reduce((a, b) => (a.deviation >= b.deviation ? a : b));
        const totals = results.map(({ seed, total }) => ({ seed, total }));
        const less = totals.reduce((a, b) => (a.total <= b.total ? a : b));
        const more = totals.reduce((a, b) => (a.total >= b.total ? a : b));
        const exact = totals.filter((item) => item.total === 0).length;
        const stats = { cards, gaps, cases: results.length, exact, months: months.length, certain, worstLess, worstMore, less, more };
        process.stdout.write(`Simulação de faturas em centavos ${JSON.stringify(stats)}\n`);
        if (cards === 2 && !gaps) {
            expect(results.find((result) => result.seed === 39_631)?.ambiguous ?? 0).toBeGreaterThan(0);
        }
    });
});
