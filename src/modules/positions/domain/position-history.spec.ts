import { describe, expect, it } from 'vitest';
import { CostOperation, OperationKind } from './investment-operations.types';
import { changesPosition, HistoryResult, replayHistory, samePriceToCents, sameQuantity } from './position-history';

function op(
    kind: OperationKind,
    quantity: string,
    unitPrice: string | null,
    tradeDate: string,
    extra: Partial<CostOperation> = {}
): CostOperation {
    return {
        kind,
        quantity,
        unitPrice,
        tradeDate,
        lineNumber: 1,
        feesMinor: 0,
        currency: 'BRL',
        dayTrade: false,
        historyOnly: false,
        ...extra
    };
}

const HISTORY: CostOperation[] = [
    op('sell', '50', '45', '2025-08-05'),
    op('buy', '100', '30', '2024-03-10'),
    op('buy', '100', '40', '2025-02-10')
];

describe('replayHistory', () => {
    it('rebuilds the balance at a date from the operations traded up to it, in date order', () => {
        expect(replayHistory(HISTORY, '2024-12-31')).toEqual({
            ok: true,
            state: { balance: { quantity: '100', averagePrice: '30' }, costKnown: true, bonusCostKnown: true }
        });
        expect(replayHistory(HISTORY, '2025-12-31')).toEqual({
            ok: true,
            state: { balance: { quantity: '150', averagePrice: '35' }, costKnown: true, bonusCostKnown: true }
        });
        expect(replayHistory(HISTORY, null)).toEqual(replayHistory(HISTORY, '2025-12-31'));
    });

    it('starts empty before the first operation', () => {
        expect(replayHistory(HISTORY, '2023-12-31')).toEqual({ ok: true, state: { balance: null, costKnown: true, bonusCostKnown: true } });
    });

    it('applies operations stored as history only and ignores the day trade flag', () => {
        const recorded: CostOperation[] = [op('buy', '10', '20', '2024-01-02', { historyOnly: true, dayTrade: true })];

        expect(replayHistory(recorded, null)).toEqual({
            ok: true,
            state: { balance: { quantity: '10', averagePrice: '20' }, costKnown: true, bonusCostKnown: true }
        });
    });

    it('marks the bonus cost unknown after a bonus without price, until the position is emptied', () => {
        const operations: CostOperation[] = [
            op('buy', '10', '20', '2024-01-02'),
            op('bonus', '2', null, '2024-02-02'),
            op('sell', '12', '30', '2024-03-02')
        ];

        expect(replayHistory(operations, '2024-02-28')).toMatchObject({
            ok: true,
            state: { balance: { quantity: '12' }, costKnown: true, bonusCostKnown: false }
        });
        expect(replayHistory(operations, null)).toEqual({ ok: true, state: { balance: null, costKnown: true, bonusCostKnown: true } });
    });

    it('marks the cost unknown after a buy without price, until the position is emptied', () => {
        const operations: CostOperation[] = [
            op('buy', '10', '20', '2024-01-02'),
            op('buy', '5', null, '2024-02-02'),
            op('sell', '15', '30', '2024-03-02'),
            op('buy', '4', '10', '2024-04-02')
        ];

        expect(replayHistory(operations, '2024-02-28')).toMatchObject({
            ok: true,
            state: { balance: { quantity: '15' }, costKnown: false, bonusCostKnown: true }
        });
        expect(replayHistory(operations, '2024-03-31')).toEqual({
            ok: true,
            state: { balance: null, costKnown: true, bonusCostKnown: true }
        });
        expect(replayHistory(operations, null)).toEqual({
            ok: true,
            state: { balance: { quantity: '4', averagePrice: '10' }, costKnown: true, bonusCostKnown: true }
        });
    });

    it('fails when a sell is larger than the balance', () => {
        const result: HistoryResult = replayHistory([op('buy', '10', '20', '2024-01-02'), op('sell', '11', '20', '2024-02-02')], null);

        expect(result).toMatchObject({ ok: false, error: { code: 'sell_exceeds_position' } });
    });
});

describe('position helpers', () => {
    it('tells position operations from the others', () => {
        const kinds: OperationKind[] = ['buy', 'sell', 'split', 'reverse_split', 'bonus'];

        expect(kinds.every((kind: OperationKind): boolean => changesPosition(kind))).toBe(true);
        expect(changesPosition('income')).toBe(false);
        expect(changesPosition('transfer')).toBe(false);
    });

    it('compares quantities exactly and prices to the cent', () => {
        expect(sameQuantity('150', '150.0000000000')).toBe(true);
        expect(samePriceToCents('35.004', '35.00000000')).toBe(true);
        expect(samePriceToCents('35.006', '35.00000000')).toBe(false);
        expect(samePriceToCents(null, null)).toBe(true);
        expect(samePriceToCents(null, '1')).toBe(false);
    });
});
