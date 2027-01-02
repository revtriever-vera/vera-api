import { describe, expect, it } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import {
    canonicalAllocationsOf,
    fundedAllocationsOf,
    registrationExportItemOf,
    registrationMatchesRequest,
    registrationResponseOf,
    sameAllocations,
    sameIdSet,
    sumAllocations
} from './group-contribution-registration';
import { GroupContributionRegistration } from './group-contribution-registration.types';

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
    });

    it('compara alocações, conjuntos de ids e equivalência de pedido de forma estrita', () => {
        const firstId = IdUtil.newId();
        const secondId = IdUtil.newId();
        const registration: GroupContributionRegistration = {
            id: IdUtil.newId(),
            requestId: IdUtil.newId(),
            changeId: IdUtil.newId(),
            amountMinor: 900_000,
            valueDate: '2027-01-02',
            requestedValueDate: null,
            totalBeforeMinor: 6_240_000,
            totalAfterMinor: 7_140_000,
            allocations: [
                { group: 'fixed_income', amountMinor: 42_626, balanceId: firstId },
                { group: 'stocks', amountMinor: 857_374, balanceId: secondId }
            ],
            createdAt: '2027-01-02T10:00:00.000Z',
            undoneAt: null
        };

        expect(sameAllocations(registration.allocations, [{ group: 'fixed_income', amountMinor: 42_626 }])).toBe(false);
        expect(
            sameAllocations(registration.allocations, [
                { group: 'fixed_income', amountMinor: 42_626 },
                { group: 'stocks', amountMinor: 857_374 }
            ])
        ).toBe(true);
        expect(sameIdSet([firstId, secondId], [secondId, firstId])).toBe(true);
        expect(sameIdSet([firstId, secondId], [firstId, firstId])).toBe(false);
        expect(sameIdSet([firstId, secondId], [firstId])).toBe(false);

        expect(
            registrationMatchesRequest(
                registration,
                900_000,
                [
                    { group: 'fixed_income', amountMinor: 42_626 },
                    { group: 'stocks', amountMinor: 857_374 }
                ],
                null
            )
        ).toBe(true);
        expect(
            registrationMatchesRequest(
                registration,
                900_000,
                [
                    { group: 'fixed_income', amountMinor: 42_626 },
                    { group: 'stocks', amountMinor: 857_374 }
                ],
                '2027-01-02'
            )
        ).toBe(false);
        expect(registrationMatchesRequest(registration, 120_000, [{ group: 'stocks', amountMinor: 120_000 }], null)).toBe(false);

        expect(registrationResponseOf(registration)).toEqual({
            requestId: registration.requestId,
            currency: 'BRL',
            amountMinor: 900_000,
            valueDate: '2027-01-02',
            totalBeforeMinor: 6_240_000,
            totalAfterMinor: 7_140_000,
            allocations: registration.allocations,
            undo: { changeId: registration.changeId, balanceIds: [firstId, secondId] }
        });
        expect(registrationExportItemOf(registration)).toEqual({
            requestId: registration.requestId,
            changeId: registration.changeId,
            currency: 'BRL',
            amountMinor: 900_000,
            valueDate: '2027-01-02',
            totalBeforeMinor: 6_240_000,
            totalAfterMinor: 7_140_000,
            allocations: registration.allocations,
            createdAt: '2027-01-02T10:00:00.000Z',
            undoneAt: null
        });
    });
});
