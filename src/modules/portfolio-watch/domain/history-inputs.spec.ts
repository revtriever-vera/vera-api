import { describe, expect, it } from 'vitest';
import {
    assetHistoriesOf,
    firstHistoryDateOf,
    foreignCurrenciesOf,
    HistoryAssetRow,
    HistoryOperationRow,
    HistoryPositionRow,
    priceRequestsOf
} from './history-inputs';
import { AssetHistory } from './history-rebuild.types';

function position(overrides: Partial<HistoryPositionRow> = {}): HistoryPositionRow {
    return {
        id: 'pos-1',
        assetId: 'petr4',
        holderUserId: null,
        quantity: '100',
        averagePrice: '36',
        createdOn: '2026-11-28',
        ...overrides
    };
}

function operation(overrides: Partial<HistoryOperationRow> = {}): HistoryOperationRow {
    return {
        assetId: 'petr4',
        holderUserId: null,
        kind: 'buy',
        tradeDate: '2025-02-10',
        lineNumber: 1,
        quantity: '100',
        unitPrice: '36.1',
        countsForQuantity: true,
        ...overrides
    };
}

const ASSETS: Map<string, HistoryAssetRow> = new Map([
    ['petr4', { id: 'petr4', currency: 'BRL', market: 'B3' }],
    ['bitcoin', { id: 'bitcoin', currency: 'USD', market: 'CRYPTO' }]
]);

describe('entrada da reconstrução', () => {
    it('o day trade não muda a quantidade, mas o preço dele serve de estimativa', () => {
        const [history]: AssetHistory[] = assetHistoriesOf(
            [position()],
            [operation(), operation({ kind: 'sell', tradeDate: '2025-03-05', quantity: '10', unitPrice: '37', countsForQuantity: false })],
            ASSETS,
            new Map([['pos-1', 'acoes']])
        );

        expect(history?.lines[0]?.operations).toHaveLength(1);
        expect(history?.trades).toEqual([
            { tradeDate: '2025-02-10', unitPrice: '36.1' },
            { tradeDate: '2025-03-05', unitPrice: '37' }
        ]);
        expect(history).toMatchObject({ classId: 'acoes', averagePrice: '36' });
    });

    it('operações de um ativo sem posição ativa (posição apagada) ficam fora do histórico inteiro', () => {
        const histories: AssetHistory[] = assetHistoriesOf([], [operation()], ASSETS, new Map());

        expect(histories).toEqual([]);
    });

    it('cada titular é uma linha, com as operações dele', () => {
        const [history]: AssetHistory[] = assetHistoriesOf(
            [position(), position({ id: 'pos-2', holderUserId: 'user-2', quantity: '5' })],
            [operation(), operation({ holderUserId: 'user-2', quantity: '5' })],
            ASSETS,
            new Map()
        );

        expect(history?.lines.map((line) => line.operations.length)).toEqual([1, 1]);
    });

    it('o histórico começa na primeira operação, ou na criação da posição quando há quantidade sem operação', () => {
        const explained: AssetHistory[] = assetHistoriesOf([position()], [operation()], ASSETS, new Map());
        const manual: AssetHistory[] = assetHistoriesOf(
            [position({ quantity: '110', createdOn: '2026-09-27' })],
            [operation({ tradeDate: '2026-10-02' })],
            ASSETS,
            new Map()
        );

        expect(firstHistoryDateOf(explained, [])).toBe('2025-02-10');
        expect(firstHistoryDateOf(manual, [])).toBe('2026-09-27');
        expect(
            firstHistoryDateOf(
                [],
                [{ titleId: 't', currency: 'BRL', valuations: [{ date: '2024-06-30', valueMinor: 1, estimated: false }] }]
            )
        ).toBe('2024-06-30');
        expect(firstHistoryDateOf([], [])).toBeNull();
    });

    it('pede preço só dos meses em que o ativo estava na carteira e nunca de cripto ou exterior', () => {
        const histories: AssetHistory[] = assetHistoriesOf(
            [position(), position({ id: 'pos-3', assetId: 'bitcoin' })],
            [operation(), operation({ assetId: 'bitcoin' })],
            ASSETS,
            new Map()
        );

        expect(priceRequestsOf(histories, ['2025-02', '2025-03', '2025-04'])).toEqual(new Map([['petr4', ['2025-02-28', '2025-03-31']]]));
    });

    it('só pede câmbio quando alguma moeda difere da moeda base, e nunca do real', () => {
        const histories: AssetHistory[] = assetHistoriesOf(
            [position(), position({ id: 'pos-3', assetId: 'bitcoin' })],
            [],
            ASSETS,
            new Map()
        );

        expect(foreignCurrenciesOf('BRL', histories, [])).toEqual(['USD']);
        expect(foreignCurrenciesOf('USD', histories, [])).toEqual(['USD']);
        expect(foreignCurrenciesOf('BRL', histories.slice(0, 1), [])).toEqual([]);
    });
});
