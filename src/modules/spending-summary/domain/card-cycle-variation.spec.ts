import { describe, expect, it } from 'vitest';
import { Cycle, filesOf, generator, imported, line } from '../../../../test/support/card-statement';
import { COMPLETE, payment, row } from '../../../../test/support/surplus-transaction';
import { DateUtil } from '../../../shared/utils/date.util';
import { CARD_LOOKAHEAD_DAYS } from './card-statements';
import { addMonths, monthOfDate } from './month';
import { calculateSurplus } from './monthly-surplus';
import { SurplusTransaction } from './monthly-surplus.types';

const SEED = 39_501;
const SAMPLES = 180;
const shift = (date: string, days: number): string => DateUtil.shiftIsoDate(date, days);

interface Card {
    bank: string;
    last4: string | null;
    credits: boolean;
    named: boolean;
}

interface Statement {
    rows: SurplusTransaction[];
    truth: number;
    omitted: number;
}

function purchasesAfterClose(close: string, days: number, random: (limit: number) => number) {
    const prices = Array.from({ length: days }, () => 100 + random(5_000));
    return {
        lines: prices.map((price, i) => line(shift(close, i + 1), 'Mercado', price)),
        cost: prices.reduce((sum, price) => sum + price, 0)
    };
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
            line(shift(close, i === 0 ? -160 : -14), `Curso parcela ${String(i + 1)}/6`, installment),
            line(shift(close, -3), 'Loja ' + card.bank, shop),
            line(shift(close, -1), 'Estorno Loja ' + card.bank, -refund),
            line(close, 'Oficina', last)
        ];
        const balance = carried + cost;
        const paid = i % 3 === 1 ? Math.floor(balance * 0.15) : balance;
        carried = balance - paid;
        const first = 1 + random(paid - 1);
        const parts = i % 3 === 0 ? [first, paid - first] : [paid];
        const payments = debits(card, shift(close, days + delay), parts, i);
        opening = purchasesAfterClose(close, days, random);
        if (card.credits) {
            opening.lines.push(...payments.map((part) => line(shift(part.date, random(5)), 'Pagamento recebido', part.amountMinor)));
        }
        return { lines, payments, cost };
    });
    const files = filesOf(cycles.slice(missing), Math.floor(seed / 3) % 3);
    const purchases = imported([...files, opening.lines], card.bank, card.last4);
    return {
        rows: [...purchases, ...cycles.flatMap((cycle) => cycle.payments)],
        truth: cycles.reduce((sum, cycle) => sum + cycle.cost, opening.cost),
        omitted: cycles.slice(0, missing).reduce((sum, cycle) => sum + cycle.cost, 0)
    };
}

function statements(seed: number, cards: number, missing: number): Statement[] {
    const named = seed % 2 === 0;
    const nubank = { bank: 'Nubank', last4: null, credits: seed % 4 < 2, named };
    const inter = { bank: 'Inter', last4: '4321', credits: seed % 8 < 4, named };
    const first = statement(seed, nubank, missing);
    return cards === 1 ? [first] : [first, statement(seed + 997, inter, missing === 0 ? 0 : Math.floor(seed / 8) % 4)];
}

function measure(seed: number, cards: number, missing: number) {
    const data = statements(seed, cards, missing);
    const truth = data.reduce((sum, account) => sum + account.truth, 0);
    const omitted = data.reduce((sum, account) => sum + account.omitted, 0);
    const rows = data.flatMap((account) => account.rows);
    const months = new Set(rows.map((item) => monthOfDate(item.date)));
    const context = JSON.stringify({ seed, cards, missing, truth, omitted });
    let expenses = 0;
    let unknown = 0;
    let ambiguousMonths = 0;
    const ids: string[] = [];
    for (const month of months) {
        const end = shift(addMonths(month, 1) + '-01', CARD_LOOKAHEAD_DAYS - 1);
        const income = row('salary', month + '-05', 500_000, { categoryKind: 'income' });
        const result = calculateSurplus(month, [...rows.filter((item) => item.date <= end), income], COMPLETE);
        const entries = result.entries.filter((item) => item.kind !== 'income');
        ids.push(...entries.map((item) => item.transactionId));
        expenses += result.expensesMinor;
        unknown += result.undetailedCardMinor;
        const undetailed = entries.some((item) => item.kind === 'card_payment' && item.countedMinor !== 0);
        const ambiguous = entries.some((item) => item.cardIssue === 'ambiguous_card_payment');
        if (ambiguous) {
            ambiguousMonths++;
            expect(result.reasons, context + ' ' + month).toContain('ambiguous_card_payment');
        }
        expect(result.undetailedCardMinor > 0, context + ' ' + month).toBe(undetailed);
        expect(result.status, context + ' ' + month).toBe(undetailed || ambiguous ? 'partial' : 'certain');
        if (!undetailed) {
            expect(result.reasons, context + ' ' + month).toEqual(ambiguous ? ['ambiguous_card_payment'] : []);
        }
    }
    const expected = rows.filter((item) => !item.isCard || item.categoryKey !== 'card_payment');
    expect(ids.toSorted(), context).toEqual(expected.map((item) => item.id).toSorted());
    expect(expenses - unknown, context).toBe(truth - omitted);
    expect(expenses, context).toBeGreaterThanOrEqual(truth);
    if (missing === 0) {
        expect(unknown, context).toBe(0);
    }
    return { seed, missing, omitted, unknown, ambiguousMonths, deviation: unknown - omitted };
}

describe('compras até o vencimento em seis ciclos e uma fatura ainda aberta', () => {
    it.each<[number, boolean]>([
        [1, false],
        [1, true],
        [2, false],
        [2, true]
    ])('%i cartão(ões) na mesma conta, com faturas ausentes = %s', (cards, gaps) => {
        const results = Array.from({ length: SAMPLES }, (_, i) => measure(SEED + i, cards, gaps ? 1 + (i % 3) : 0));
        if (cards === 2 && !gaps) {
            const regression = results.find((result) => result.seed === 39_631);
            expect(regression?.ambiguousMonths ?? 0).toBeGreaterThan(0);
        }
        const exact = results.filter((result) => result.deviation === 0).length;
        const worst = results.reduce((a, b) => (a.deviation >= b.deviation ? a : b));
        process.stdout.write(`Simulação de faturas em centavos ${JSON.stringify({ cards, gaps, cases: results.length, exact, worst })}\n`);
        if (gaps) {
            expect(worst.deviation, JSON.stringify(worst)).toBeLessThanOrEqual(cards === 1 ? 135_944 : 243_708);
        }
    });
});
