import { describe, expect, it } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import {
    registerGroupContributionBodySchema,
    registerGroupContributionResponseSchema,
    undoGroupContributionBodySchema,
    undoGroupContributionResponseSchema
} from './group-contribution-register.schemas';

describe('group contribution registration schemas', () => {
    it('aceita pedido de registro válido com um ou vários grupos e resposta correspondente', () => {
        const requestId = IdUtil.newId();
        const changeId = IdUtil.newId();
        const firstId = IdUtil.newId();
        const secondId = IdUtil.newId();

        expect(
            registerGroupContributionBodySchema.parse({
                requestId,
                amountMinor: 900_000,
                allocations: [
                    { group: 'stocks', amountMinor: 857_374 },
                    { group: 'fixed_income', amountMinor: 42_626 }
                ],
                valueDate: '2027-01-02'
            })
        ).toMatchObject({ requestId, amountMinor: 900_000, valueDate: '2027-01-02' });

        expect(
            registerGroupContributionResponseSchema.parse({
                requestId,
                currency: 'BRL',
                amountMinor: 900_000,
                valueDate: '2027-01-02',
                totalBeforeMinor: 6_240_000,
                totalAfterMinor: 7_140_000,
                allocations: [
                    { group: 'fixed_income', amountMinor: 42_626, balanceId: firstId },
                    { group: 'stocks', amountMinor: 857_374, balanceId: secondId }
                ],
                undo: { changeId, balanceIds: [firstId, secondId] }
            })
        ).toMatchObject({ requestId, amountMinor: 900_000 });

        expect(undoGroupContributionBodySchema.parse({ changeId, balanceIds: [firstId, secondId] })).toEqual({
            changeId,
            balanceIds: [firstId, secondId]
        });
        expect(undoGroupContributionResponseSchema.parse({ revertedIds: [firstId], skippedIds: [secondId] })).toEqual({
            revertedIds: [firstId],
            skippedIds: [secondId]
        });
    });

    it.each([
        { requestId: 'invalid', amountMinor: 120_000, allocations: [{ group: 'stocks', amountMinor: 120_000 }] },
        { requestId: IdUtil.newId(), amountMinor: 0, allocations: [{ group: 'stocks', amountMinor: 120_000 }] },
        { requestId: IdUtil.newId(), amountMinor: 100_000_000_001, allocations: [{ group: 'stocks', amountMinor: 120_000 }] },
        { requestId: IdUtil.newId(), amountMinor: 120_000, allocations: [] },
        { requestId: IdUtil.newId(), amountMinor: 120_000, allocations: [{ group: 'stocks', amountMinor: 0 }] },
        {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            allocations: [
                { group: 'stocks', amountMinor: 60_000 },
                { group: 'stocks', amountMinor: 60_000 }
            ]
        },
        { requestId: IdUtil.newId(), amountMinor: 120_000, allocations: [{ group: 'other', amountMinor: 120_000 }] },
        {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }],
            valueDate: '2027-02-30'
        },
        {
            requestId: IdUtil.newId(),
            amountMinor: 120_000,
            allocations: [{ group: 'stocks', amountMinor: 120_000 }],
            companyId: IdUtil.newId()
        }
    ])('recusa corpo de registro malformado %j', (payload) => {
        expect(registerGroupContributionBodySchema.safeParse(payload).success).toBe(false);
    });

    it('recusa pedido de desfazer com ids vazios, duplicados ou campo extra', () => {
        const changeId = IdUtil.newId();
        const balanceId = IdUtil.newId();

        for (const invalid of [
            { changeId, balanceIds: [] },
            { changeId, balanceIds: [balanceId, balanceId] },
            { changeId: 'invalid', balanceIds: [balanceId] },
            { changeId, balanceIds: [balanceId], extra: true }
        ]) {
            expect(undoGroupContributionBodySchema.safeParse(invalid).success).toBe(false);
        }
    });
});
