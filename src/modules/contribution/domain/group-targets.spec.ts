import { describe, expect, it } from 'vitest';
import { GroupTargetsMustSum100Error } from './contribution.errors';
import {
    columnsFromTargets,
    resolveGroupTargets,
    sameGroupTargets,
    suggestGroupTargetsFromLegacy,
    targetsFromRow,
    toGroupTargetItems
} from './group-targets';
import { GroupTargetMap, GroupTargetsRow } from './group-targets.types';

function sumError(action: () => unknown): GroupTargetsMustSum100Error {
    try {
        action();
    } catch (error: unknown) {
        return error as GroupTargetsMustSum100Error;
    }
    throw new Error('did not throw');
}

describe('resolveGroupTargets', () => {
    it('aceita os cinco grupos somando 10000 e preenche grupos omitidos com zero', () => {
        const full: GroupTargetMap = resolveGroupTargets([
            { group: 'fixed_income', targetBps: 6000 },
            { group: 'stocks', targetBps: 2500 },
            { group: 'real_estate_funds', targetBps: 1500 },
            { group: 'international', targetBps: 0 },
            { group: 'crypto', targetBps: 0 }
        ]);
        const omitted: GroupTargetMap = resolveGroupTargets([
            { group: 'fixed_income', targetBps: 6000 },
            { group: 'stocks', targetBps: 2500 },
            { group: 'real_estate_funds', targetBps: 1500 }
        ]);

        expect(full).toEqual({
            fixed_income: 6000,
            stocks: 2500,
            real_estate_funds: 1500,
            international: 0,
            crypto: 0
        });
        expect(omitted).toEqual(full);
    });

    it('rejeita soma diferente de 10000 informando sumBps', () => {
        expect(
            sumError(() =>
                resolveGroupTargets([
                    { group: 'fixed_income', targetBps: 6000 },
                    { group: 'stocks', targetBps: 2500 },
                    { group: 'real_estate_funds', targetBps: 1499 }
                ])
            ).meta
        ).toEqual({ sumBps: 9999 });
        expect(
            sumError(() =>
                resolveGroupTargets([
                    { group: 'fixed_income', targetBps: 6000 },
                    { group: 'stocks', targetBps: 2500 },
                    { group: 'real_estate_funds', targetBps: 1501 }
                ])
            ).meta
        ).toEqual({ sumBps: 10001 });
    });
});

describe('group target conversions', () => {
    it('converte entre mapa, lista canônica e colunas de banco preservando igualdade', () => {
        const map: GroupTargetMap = {
            fixed_income: 6000,
            stocks: 2500,
            real_estate_funds: 1500,
            international: 0,
            crypto: 0
        };
        const row: GroupTargetsRow = {
            id: '0199c3a0-0000-7000-8000-000000000001',
            companyId: '0199c3a0-0000-7000-8000-000000000002',
            changeId: '0199c3a0-0000-7000-8000-000000000003',
            previousTargets: null,
            createdAt: new Date('2027-01-02T10:00:00Z'),
            updatedAt: new Date('2027-01-02T10:00:00Z'),
            deletedAt: null,
            ...columnsFromTargets(map)
        };

        expect(targetsFromRow(row)).toEqual(map);
        expect(toGroupTargetItems(map)).toEqual([
            { group: 'fixed_income', targetBps: 6000 },
            { group: 'stocks', targetBps: 2500 },
            { group: 'real_estate_funds', targetBps: 1500 },
            { group: 'international', targetBps: 0 },
            { group: 'crypto', targetBps: 0 }
        ]);
        expect(sameGroupTargets(map, targetsFromRow(row))).toBe(true);
        expect(sameGroupTargets(map, { ...map, stocks: 2000, crypto: 500 })).toBe(false);
    });
});

describe('suggestGroupTargetsFromLegacy', () => {
    it('agrega classes legadas nos cinco grupos quando todas com meta > 0 mapeiam e somam 10000', () => {
        const suggested = suggestGroupTargetsFromLegacy([
            { id: '1', systemKey: 'rf_pos', aliasKeys: [], targetBps: 3000 },
            { id: '2', systemKey: 'rf_pre', aliasKeys: [], targetBps: 1000 },
            { id: '3', systemKey: 'rf_ipca', aliasKeys: [], targetBps: 2000 },
            { id: '4', systemKey: 'acoes_br', aliasKeys: [], targetBps: 2500 },
            { id: '5', systemKey: 'fii', aliasKeys: [], targetBps: 1500 },
            { id: '6', systemKey: 'acoes_eua', aliasKeys: [], targetBps: 0 },
            { id: '7', systemKey: 'reits', aliasKeys: [], targetBps: 0 },
            { id: '8', systemKey: 'cripto', aliasKeys: [], targetBps: 0 },
            { id: '9', systemKey: null, aliasKeys: [], targetBps: 0 }
        ]);

        expect(suggested).toEqual([
            { group: 'fixed_income', targetBps: 6000 },
            { group: 'stocks', targetBps: 2500 },
            { group: 'real_estate_funds', targetBps: 1500 },
            { group: 'international', targetBps: 0 },
            { group: 'crypto', targetBps: 0 }
        ]);
    });

    it('aceita classe criada pelo usuário que absorveu apenas chaves do mesmo grupo', () => {
        const suggested = suggestGroupTargetsFromLegacy([
            { id: '1', systemKey: null, aliasKeys: ['acoes_eua', 'reits'], targetBps: 4000 },
            { id: '2', systemKey: 'rf_pos', aliasKeys: [], targetBps: 6000 }
        ]);

        expect(suggested).toEqual([
            { group: 'fixed_income', targetBps: 6000 },
            { group: 'stocks', targetBps: 0 },
            { group: 'real_estate_funds', targetBps: 0 },
            { group: 'international', targetBps: 4000 },
            { group: 'crypto', targetBps: 0 }
        ]);
    });

    it('devolve null quando uma classe customizada sem grupo tem meta > 0 ou quando a soma não fecha 10000', () => {
        expect(
            suggestGroupTargetsFromLegacy([
                { id: '1', systemKey: 'rf_pos', aliasKeys: [], targetBps: 8000 },
                { id: '2', systemKey: null, aliasKeys: [], targetBps: 2000 }
            ])
        ).toBeNull();
        expect(
            suggestGroupTargetsFromLegacy([
                { id: '1', systemKey: 'rf_pos', aliasKeys: [], targetBps: 5000 },
                { id: '2', systemKey: 'acoes_br', aliasKeys: [], targetBps: 4000 }
            ])
        ).toBeNull();
    });
});
