import { describe, expect, it } from 'vitest';
import { row } from '../../../../test/support/surplus-transaction';
import { DateUtil } from '../../../shared/utils/date.util';
import { transactionPairs } from '../../recurring/services/transaction-pairs';
import { StatementParserService } from '../../statement-import/services/statement-parser.service';
import { TransactionFingerprintService } from '../../transactions/services/transaction-fingerprint.service';
import { reconcileCardPayments } from './card-statements';
import { SurplusTransaction } from './monthly-surplus.types';

const shift = (date: string, days: number): string => DateUtil.shiftIsoDate(date, days);
const parser = new StatementParserService(new TransactionFingerprintService());

interface Cycle {
    lines: string[];
    payments: SurplusTransaction[];
    cost: number;
}

function generator(seed: number) {
    let state = seed;
    return (limit: number): number => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state % limit;
    };
}

function line(date: string, label: string, cost: number): string {
    return [date, label, (cost / 100).toFixed(2)].join(',');
}

function history(seed: number): Cycle[] {
    const random = generator(seed);
    const closingDay = 3 + random(10);
    const installment = 2_000 + random(8_000);
    let carried = 0;
    let credits: string[] = [];
    return Array.from({ length: 6 }, (_, i): Cycle => {
        const close = new Date(Date.UTC(2026, i, closingDay)).toISOString().slice(0, 10);
        const due = shift(close, 7);
        const opening = new Date(Date.UTC(2026, i - 1, closingDay + 1 + random(4))).toISOString().slice(0, 10);
        const food = 4_000 + random(10_000);
        const store = 20_000 + random(50_000);
        const refund = 100 + random(2_000);
        const cost = food + store + installment - refund;
        const lines = [
            ...credits,
            line(opening, 'Mercado', food),
            line(shift(close, i === 0 ? -160 : -14), `Curso parcela ${String(i + 1)}/6`, installment),
            line(shift(close, -8), 'Loja Sul', store),
            line(shift(close, -3), 'Estorno Loja Sul', -refund)
        ];
        const balance = carried + cost;
        const minimum = i === 1 || i === 4;
        const paid = minimum ? Math.floor(balance * 0.15) : balance;
        carried = balance - paid;
        const first = 100 + random(Math.floor(paid / 2));
        const parts = i % 3 === 0 ? [first, paid - first] : [paid];
        const payments = parts.map((amount, index) =>
            row(`bank-${String(i)}-${String(index)}`, shift(due, index + 1 - parts.length), -amount, {
                categoryKind: 'transfer',
                categoryKey: 'card_payment',
                normalizedDescription: 'PAGAMENTO FATURA NUBANK'
            })
        );
        credits = payments.map((part) => line(shift(part.date, random(5)), 'Pagamento recebido', part.amountMinor));
        return { lines, payments, cost };
    });
}

function filesOf(cycles: Cycle[], layout: number): string[][] {
    if (layout === 0) {
        return cycles.map((cycle) => cycle.lines);
    }
    if (layout === 1) {
        return cycles.flatMap(({ lines }) => [lines.slice(0, -2), lines]);
    }
    return [cycles.flatMap((cycle) => cycle.lines)];
}

function imported(files: string[][]): SurplusTransaction[] {
    const unique = new Map<string, SurplusTransaction>();
    for (const lines of files) {
        const bytes = Buffer.from(['date,title,amount', ...lines].join('\n'));
        const { statement } = parser.parse(bytes, { currency: 'BRL' });
        const items = parser.toIncoming(statement.rows, 'card', 'BRL');
        items.forEach(({ externalId, date, description, amountMinor }) => {
            const payment = description === 'Pagamento recebido';
            unique.set(
                externalId,
                row(externalId, date, amountMinor, {
                    accountId: 'card',
                    isCard: true,
                    institutionName: 'Nubank',
                    description,
                    normalizedDescription: description.toUpperCase(),
                    categoryKey: payment ? 'card_payment' : null,
                    categoryKind: payment ? 'transfer' : null
                })
            );
        });
    }
    return [...unique.values()];
}

function simulate(seed: number, missing: number): void {
    const cycles = history(seed);
    const payments = cycles.flatMap((cycle) => cycle.payments);
    const cards = imported(filesOf(cycles.slice(missing), seed % 3));
    const rows = [...payments, ...cards];
    const { paymentCredits } = transactionPairs(rows, '2025-01-01');
    const results = reconcileCardPayments(rows, paymentCredits);
    const unknown = [...results.values()].reduce((sum, payment) => sum - payment.countedMinor, 0);
    const omitted = cycles.slice(0, missing).reduce((sum, cycle) => sum + cycle.cost, 0);
    const context = `semente ${String(seed)}, faturas ausentes ${String(missing)}`;
    expect(results.size, context).toBe(payments.length);
    expect(unknown, context).toBe(omitted);
    if (missing === 0) {
        expect(
            [...results.values()].every((item) => item.reason === null && item.countedMinor === 0),
            context
        ).toBe(true);
    }
}

describe('saldo devedor em seis ciclos de cartão', () => {
    it.each<[string, number]>([
        ['faturas fechadas', 0],
        ['abertas reenviadas', 1],
        ['vários ciclos no mesmo CSV', 2]
    ])('%s, com e sem as primeiras faturas', (_name, mode) => {
        for (let i = 0; i < 60; i++) {
            const seed = 39_501 + 3 * i + mode;
            simulate(seed, 0);
            simulate(seed, 1 + (i % 3));
        }
    });
});
