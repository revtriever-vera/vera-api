import { StatementParserService } from '../../src/modules/statement-import/services/statement-parser.service';
import { TransactionFingerprintService } from '../../src/modules/transactions/services/transaction-fingerprint.service';
import type { SurplusTransaction } from '../../src/modules/spending-summary/domain/monthly-surplus.types';
import { row } from './surplus-transaction';

const parser = new StatementParserService(new TransactionFingerprintService());

export interface Cycle {
    lines: string[];
    payments: SurplusTransaction[];
    cost: number;
}

export function generator(seed: number): (limit: number) => number {
    let state = seed;
    return (limit: number): number => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state % limit;
    };
}

export function line(date: string, label: string, cost: number): string {
    return [date, label, (cost / 100).toFixed(2)].join(',');
}

export function filesOf(cycles: Cycle[], layout: number): string[][] {
    if (layout === 0) {
        return cycles.map((cycle) => cycle.lines);
    }
    if (layout === 1) {
        return cycles.flatMap(({ lines }) => [lines.slice(0, -2), lines]);
    }
    return [cycles.flatMap((cycle) => cycle.lines)];
}

function parseFile(lines: string[], bank: string, last4: string | null): SurplusTransaction[] {
    const bytes = Buffer.from(['date,title,amount', ...lines].join('\n'));
    const { statement } = parser.parse(bytes, { currency: 'BRL' });
    return parser.toIncoming(statement.rows, bank, 'BRL').map(({ externalId, date, description, amountMinor }) => {
        const payment = description === 'Pagamento recebido';
        return row(externalId, date, amountMinor, {
            accountId: bank,
            isCard: true,
            institutionName: bank,
            numberLast4: last4,
            description,
            normalizedDescription: description.toUpperCase(),
            categoryKey: payment ? 'card_payment' : null,
            categoryKind: payment ? 'transfer' : null
        });
    });
}

export function imported(files: string[][], bank: string = 'Nubank', last4: string | null = null): SurplusTransaction[] {
    const unique = new Map<string, SurplusTransaction>();
    for (const lines of files) {
        const rows = parseFile(lines, bank, last4);
        rows.forEach((item) => unique.set(item.id, item));
    }
    return [...unique.values()];
}
