import { describe, expect, it } from 'vitest';
import {
    groupContributionQuerySchema,
    groupTargetsInverseSchema,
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

describe('groupContributionQuerySchema', () => {
    it('aceita ausência de valor ou inteiro positivo até o limite', () => {
        expect(groupContributionQuerySchema.parse({})).toEqual({ amountMinor: undefined });
        expect(groupContributionQuerySchema.parse({ amountMinor: '120000' })).toEqual({ amountMinor: 120_000 });
        expect(groupContributionQuerySchema.parse({ amountMinor: '1' })).toEqual({ amountMinor: 1 });
        expect(groupContributionQuerySchema.parse({ amountMinor: '100000000000' })).toEqual({ amountMinor: 100_000_000_000 });
    });

    it.each(['', '0', '-5', '1.5', 'abc', '100000000001'])('recusa amountMinor=%s', (amountMinor) => {
        expect(groupContributionQuerySchema.safeParse({ amountMinor }).success).toBe(false);
    });
});

describe('undoGroupTargetsBodySchema and groupTargetsInverseSchema', () => {
    it('valida changeId e o registro inverso do desfazer', () => {
        const changeId = '0199c3a0-0000-7000-8000-000000000001';

        expect(undoGroupTargetsBodySchema.parse({ changeId })).toEqual({ changeId });
        expect(undoGroupTargetsBodySchema.safeParse({ changeId: 'invalid' }).success).toBe(false);
        expect(groupTargetsInverseSchema.parse({ kind: 'empty' })).toEqual({ kind: 'empty' });
        expect(
            groupTargetsInverseSchema.parse({
                kind: 'targets',
                targets: { fixed_income: 6000, stocks: 2500, real_estate_funds: 1500, international: 0, crypto: 0 }
            })
        ).toMatchObject({ kind: 'targets' });
    });
});
