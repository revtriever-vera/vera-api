import { describe, expect, it } from 'vitest';
import {
    groupContributionRequestSchema,
    groupContributionResponseSchema,
    groupTargetsInverseSchema,
    registerGroupContributionBodySchema,
    registerGroupContributionResponseSchema,
    saveGroupTargetsBodySchema,
    undoGroupTargetsBodySchema
} from './group-targets.schemas';

describe('saveGroupTargetsBodySchema', () => {
    it('aceita grupos válidos sem duplicidade', () => {
        const parsed = saveGroupTargetsBodySchema.parse({
            targets: [
                { group: 'fixed_income', targetBps: 6000 },
                { group: 'stocks', targetBps: 2500 },
                { group: 'real_estate_funds', targetBps: 1500 }
            ]
        });

        expect(parsed.targets).toHaveLength(3);
    });

    it.each([
        { targets: [] },
        { targets: [{ group: 'other', targetBps: 10_000 }] },
        { targets: [{ group: 'stocks', targetBps: -1 }] },
        { targets: [{ group: 'stocks', targetBps: 10_001 }] },
        { targets: [{ group: 'stocks', targetBps: 100.5 }] },
        {
            targets: [
                { group: 'stocks', targetBps: 5000 },
                { group: 'stocks', targetBps: 5000 }
            ]
        },
        { targets: [{ group: 'stocks', targetBps: 10_000 }], companyId: '0199c3a0-0000-7000-8000-000000000001' }
    ])('recusa entrada malformada %j', (payload) => {
        expect(saveGroupTargetsBodySchema.safeParse(payload).success).toBe(false);
    });
});

describe('groupContributionRequestSchema', () => {
    it('aceita corpo vazio ou inteiro positivo até o limite', () => {
        expect(groupContributionRequestSchema.parse({})).toEqual({ amountMinor: undefined });
        expect(groupContributionRequestSchema.parse({ amountMinor: 120_000 })).toEqual({ amountMinor: 120_000 });
        expect(groupContributionRequestSchema.parse({ amountMinor: 1 })).toEqual({ amountMinor: 1 });
        expect(groupContributionRequestSchema.parse({ amountMinor: 100_000_000_000 })).toEqual({ amountMinor: 100_000_000_000 });
    });

    it.each([
        { amountMinor: 0 },
        { amountMinor: -5 },
        { amountMinor: 1.5 },
        { amountMinor: '120000' },
        { amountMinor: null },
        { amountMinor: 100_000_000_001 },
        { amountMinor: 1000, companyId: '0199c3a0-0000-7000-8000-000000000001' }
    ])('recusa entrada inválida %j', (payload) => {
        expect(groupContributionRequestSchema.safeParse(payload).success).toBe(false);
    });
});

describe('undoGroupTargetsBodySchema, groupTargetsInverseSchema and groupContributionResponseSchema', () => {
    it('valida changeId, inverso do desfazer e cada variante da resposta por estado', () => {
        const id = '0199c3a0-0000-7000-8000-000000000001';

        expect(undoGroupTargetsBodySchema.parse({ changeId: id })).toEqual({ changeId: id });
        expect(undoGroupTargetsBodySchema.safeParse({ changeId: 'invalid' }).success).toBe(false);
        expect(groupTargetsInverseSchema.parse({ kind: 'empty' })).toEqual({ kind: 'empty' });
        expect(
            groupTargetsInverseSchema.parse({
                kind: 'targets',
                targets: { fixed_income: 6000, stocks: 2500, real_estate_funds: 1500, international: 0, crypto: 0 }
            })
        ).toMatchObject({ kind: 'targets' });
        expect(
            groupContributionResponseSchema.parse({
                status: 'group_only',
                priorityGroup: 'stocks'
            })
        ).toEqual({ status: 'group_only', priorityGroup: 'stocks' });
        expect(
            groupContributionResponseSchema.parse({
                status: 'missing_split',
                suggestedTargets: null
            })
        ).toEqual({ status: 'missing_split', suggestedTargets: null });
        expect(
            groupContributionResponseSchema.parse({
                status: 'uncertain_balances',
                blockedItems: [
                    {
                        kind: 'fixed_income',
                        id,
                        group: 'fixed_income',
                        name: 'CDB antigo',
                        symbol: null,
                        bank: null,
                        product: 'cdb',
                        reason: 'missing_index'
                    }
                ]
            })
        ).toMatchObject({ status: 'uncertain_balances' });
        expect(
            groupContributionResponseSchema.parse({
                status: 'ready',
                currency: 'BRL',
                amountMinor: 120_000,
                totalBeforeMinor: 6_240_000,
                totalAfterMinor: 6_360_000,
                priorityGroup: 'stocks',
                groups: [
                    {
                        group: 'stocks',
                        targetBps: 2500,
                        valueBeforeMinor: 900_000,
                        valueAfterMinor: 1_020_000,
                        shareBeforeBps: 1442,
                        shareAfterBps: 1604,
                        amountMinor: 120_000
                    }
                ]
            })
        ).toMatchObject({ status: 'ready' });
        expect(
            registerGroupContributionBodySchema.parse({
                requestId: id,
                amountMinor: 900_000,
                totalBeforeMinor: 6_240_000,
                allocations: [
                    { group: 'stocks', amountMinor: 857_374 },
                    { group: 'fixed_income', amountMinor: 42_626 }
                ],
                valueDate: '2027-01-02'
            })
        ).toMatchObject({ requestId: id, amountMinor: 900_000, totalBeforeMinor: 6_240_000 });
        expect(registerGroupContributionResponseSchema.parse({ changeId: id, balanceIds: [id] })).toEqual({
            changeId: id,
            balanceIds: [id]
        });
        for (const invalid of [
            { requestId: 'invalid', amountMinor: 120_000, totalBeforeMinor: 0, allocations: [{ group: 'stocks', amountMinor: 120_000 }] },
            { requestId: id, amountMinor: 0, totalBeforeMinor: 0, allocations: [{ group: 'stocks', amountMinor: 120_000 }] },
            { requestId: id, amountMinor: 120_000, allocations: [{ group: 'stocks', amountMinor: 120_000 }] },
            { requestId: id, amountMinor: 120_000, totalBeforeMinor: -1, allocations: [{ group: 'stocks', amountMinor: 120_000 }] },
            { requestId: id, amountMinor: 120_000, totalBeforeMinor: 0, allocations: [] },
            {
                requestId: id,
                amountMinor: 120_000,
                totalBeforeMinor: 0,
                allocations: [
                    { group: 'stocks', amountMinor: 60_000 },
                    { group: 'stocks', amountMinor: 60_000 }
                ]
            },
            {
                requestId: id,
                amountMinor: 120_000,
                totalBeforeMinor: 0,
                allocations: [{ group: 'stocks', amountMinor: 120_000 }],
                valueDate: '2027-02-30'
            }
        ]) {
            expect(registerGroupContributionBodySchema.safeParse(invalid).success).toBe(false);
        }
    });
});
