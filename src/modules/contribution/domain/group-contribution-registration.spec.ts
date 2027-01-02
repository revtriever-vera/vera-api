import { describe, expect, it } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import {
    activeBatchUndoOf,
    canonicalAllocationsOf,
    existingMatchesRequest,
    fundedAllocationsOf,
    sameAllocations,
    sumAllocations
} from './group-contribution-registration';

describe('group contribution registration pure rules', () => {
    it('ordena alocações na ordem canônica, soma valores e filtra grupos financiados', () => {
        const ordered = canonicalAllocationsOf([
            { group: 'stocks', amountMinor: 857_374 },
            { group: 'fixed_income', amountMinor: 42_626 }
        ]);

        expect(ordered).toEqual([
            { group: 'fixed_income', amountMinor: 42_626 },
            { group: 'stocks', amountMinor: 857_374 }
        ]);
        expect(sumAllocations(ordered)).toBe(900_000);
        expect(
            fundedAllocationsOf([
                {
                    group: 'fixed_income',
                    targetBps: 6000,
                    valueBeforeMinor: 4_240_000,
                    valueAfterMinor: 4_282_626,
                    shareBeforeBps: 6795,
                    shareAfterBps: 5998,
                    amountMinor: 42_626
                },
                {
                    group: 'stocks',
                    targetBps: 2500,
                    valueBeforeMinor: 900_000,
                    valueAfterMinor: 1_757_374,
                    shareBeforeBps: 1442,
                    shareAfterBps: 2461,
                    amountMinor: 857_374
                },
                {
                    group: 'real_estate_funds',
                    targetBps: 1500,
                    valueBeforeMinor: 1_100_000,
                    valueAfterMinor: 1_100_000,
                    shareBeforeBps: 1763,
                    shareAfterBps: 1541,
                    amountMinor: 0
                }
            ])
        ).toEqual(ordered);
        expect(sameAllocations(ordered, [{ group: 'fixed_income', amountMinor: 42_626 }])).toBe(false);
    });

    it('confere equivalência do pedido contra saldos existentes e monta o undo em ordem canônica quando ativos', () => {
        const changeId = IdUtil.newId();
        const rfId = IdUtil.newId();
        const stocksId = IdUtil.newId();
        const existing = [
            { id: stocksId, changeId, group: 'stocks' as const, valueMinor: 857_374, valueDate: '2027-01-02', deleted: false },
            { id: rfId, changeId, group: 'fixed_income' as const, valueMinor: 42_626, valueDate: '2027-01-02', deleted: false }
        ];
        const allocations = [
            { group: 'fixed_income' as const, amountMinor: 42_626 },
            { group: 'stocks' as const, amountMinor: 857_374 }
        ];

        expect(existingMatchesRequest(existing, 900_000, allocations, undefined)).toBe(true);
        expect(existingMatchesRequest(existing, 900_000, allocations, '2027-01-02')).toBe(true);
        expect(existingMatchesRequest(existing, 900_000, allocations, '2027-01-01')).toBe(false);
        expect(existingMatchesRequest(existing, 900_001, allocations, undefined)).toBe(false);
        expect(existingMatchesRequest(existing, 120_000, [{ group: 'stocks', amountMinor: 120_000 }], undefined)).toBe(false);

        expect(activeBatchUndoOf(existing)).toEqual({ changeId, balanceIds: [rfId, stocksId] });
        expect(activeBatchUndoOf([])).toBeNull();
        expect(activeBatchUndoOf([{ ...existing[0]!, deleted: true }, existing[1]!])).toBeNull();
        expect(activeBatchUndoOf([{ ...existing[0]!, changeId: IdUtil.newId() }, existing[1]!])).toBeNull();
    });
});
