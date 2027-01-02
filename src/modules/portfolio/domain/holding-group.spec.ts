import { describe, expect, it } from 'vitest';
import { resolveClassGroup, resolveHoldingGroup } from './holding-group';
import { HoldingClassRef, InvestmentGroup } from './holding-groups.types';

function classOf(systemKey: string | null, aliasKeys: readonly string[] = []): HoldingClassRef {
    return { id: 'class-1', systemKey, aliasKeys };
}

describe('resolveHoldingGroup', () => {
    it.each<[string, InvestmentGroup]>([
        ['rf_pos', 'fixed_income'],
        ['rf_pre', 'fixed_income'],
        ['rf_ipca', 'fixed_income'],
        ['acoes_br', 'stocks'],
        ['fii', 'real_estate_funds'],
        ['acoes_eua', 'international'],
        ['reits', 'international'],
        ['cripto', 'crypto']
    ])('maps default system class %s to %s', (systemKey, expected) => {
        expect(resolveHoldingGroup({ assignedClass: classOf(systemKey), suggestedClassKey: null, typeGroup: 'acoes_br' })).toBe(expected);
    });

    it('keeps a fixed-income ETF in fixed_income even though its typeGroup is acoes_br', () => {
        expect(
            resolveHoldingGroup({
                assignedClass: classOf('rf_ipca'),
                suggestedClassKey: 'rf_ipca',
                typeGroup: 'acoes_br'
            })
        ).toBe('fixed_income');
        expect(
            resolveHoldingGroup({
                assignedClass: classOf(null),
                suggestedClassKey: 'rf_pos',
                typeGroup: 'acoes_br'
            })
        ).toBe('fixed_income');
    });

    it('resolves a merged custom class from its aliasKeys when they agree on one group', () => {
        expect(
            resolveHoldingGroup({
                assignedClass: classOf(null, ['rf_pos', 'rf_pre']),
                suggestedClassKey: null,
                typeGroup: 'acoes_br'
            })
        ).toBe('fixed_income');
        expect(
            resolveHoldingGroup({
                assignedClass: classOf(null, ['acoes_br', 'fii']),
                suggestedClassKey: 'fii',
                typeGroup: 'acoes_br'
            })
        ).toBe('real_estate_funds');
    });

    it.each<[string, InvestmentGroup]>([
        ['fixed_income', 'fixed_income'],
        ['tesouro', 'fixed_income'],
        ['acoes_br', 'stocks'],
        ['fii', 'real_estate_funds'],
        ['acoes_eua', 'international'],
        ['reits', 'international'],
        ['cripto', 'crypto'],
        ['fundos', 'fixed_income'],
        ['unknown_type', 'fixed_income']
    ])('falls back to typeGroup %s -> %s when class and suggestedClassKey are absent', (typeGroup, expected) => {
        expect(resolveHoldingGroup({ assignedClass: null, suggestedClassKey: null, typeGroup })).toBe(expected);
    });
});

describe('resolveClassGroup', () => {
    it('maps system keys and single-group aliases and returns null for unmapped custom classes', () => {
        expect(resolveClassGroup(null)).toBeNull();
        expect(resolveClassGroup(classOf('rf_ipca'))).toBe('fixed_income');
        expect(resolveClassGroup(classOf(null, ['acoes_eua', 'reits']))).toBe('international');
        expect(resolveClassGroup(classOf(null, ['acoes_br', 'fii']))).toBeNull();
        expect(resolveClassGroup(classOf(null, []))).toBeNull();
    });
});
