import { describe, expect, it } from 'vitest';
import { Holding, PortfolioSnapshot } from '../../portfolio/services/portfolio-snapshot.service';
import {
    completeLiveEntries,
    missingPriceCountOf,
    monthOf,
    monthlySnapshotEntriesOf,
    monthsBefore,
    photographedMonthEntriesOf,
    priceQualityOf,
    snapshotSourceOf
} from './monthly-snapshot-entries';
import { MonthlySnapshotEntry } from './portfolio-watch.types';

function holding(overrides: Partial<Holding>): Holding {
    return {
        kind: 'position',
        id: 'p1',
        assetId: 'a1',
        classId: 'c1',
        quantity: '10',
        unitPrice: '2.5',
        priceDate: '2026-12-01',
        valueMinor: 2500,
        isSample: false,
        isZeroQuantity: false,
        ...overrides
    } as Holding;
}

function snapshotOf(holdings: Holding[]): PortfolioSnapshot {
    return { baseCurrency: 'BRL', holdings } as unknown as PortfolioSnapshot;
}

describe('monthlySnapshotEntriesOf', () => {
    it('uma linha por ativo, na moeda base', () => {
        const entries = monthlySnapshotEntriesOf(snapshotOf([holding({})]));

        expect(entries).toEqual([
            {
                assetId: 'a1',
                holdingKind: 'position',
                classId: 'c1',
                quantity: '10',
                price: '2.5',
                priceDate: '2026-12-01',
                valueMinor: 2500,
                currency: 'BRL',
                source: 'live',
                priceQuality: 'exact',
                notClosing: false
            }
        ]);
    });

    it('preserva o preço manual sem somar o saldo declarado do mesmo ativo nem fotografar renda fixa declarada', () => {
        const detailed = holding({ valueSource: 'manual' });
        const declared = holding({ id: 'declared', valueSource: 'manual', quantity: null, unitPrice: null, valueMinor: 90_000 });
        const fixed = holding({ ...declared, id: 'fixed', kind: 'fixed_income', assetId: null });

        expect(monthlySnapshotEntriesOf(snapshotOf([declared, detailed, fixed]))).toEqual(monthlySnapshotEntriesOf(snapshotOf([detailed])));
        expect(monthlySnapshotEntriesOf(snapshotOf([detailed]))).toMatchObject([{ quantity: '10', price: '2.5', valueMinor: 2500 }]);
    });

    it('soma o mesmo ativo de donos diferentes', () => {
        const entries = monthlySnapshotEntriesOf(
            snapshotOf([holding({ id: 'p1' }), holding({ id: 'p2', quantity: '5.5', valueMinor: 1375 })])
        );

        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({ quantity: '15.5', valueMinor: 3875 });
    });

    it('renda fixa entra pelo id do título, sem quantidade, e exemplo e posição zerada ficam fora', () => {
        const entries = monthlySnapshotEntriesOf(
            snapshotOf([
                holding({
                    kind: 'fixed_income',
                    id: 't1',
                    assetId: null,
                    quantity: null,
                    unitPrice: null,
                    priceDate: null,
                    valueMinor: 10_500_000
                }),
                holding({ id: 's', assetId: 'sample', isSample: true }),
                holding({ id: 'z', assetId: 'zero', isZeroQuantity: true })
            ])
        );

        expect(entries).toEqual([
            {
                assetId: 't1',
                holdingKind: 'fixed_income',
                classId: 'c1',
                quantity: null,
                price: null,
                priceDate: null,
                valueMinor: 10_500_000,
                currency: 'BRL',
                source: 'live',
                priceQuality: 'exact',
                notClosing: false
            }
        ]);
    });
});

describe('meses', () => {
    it('o mês é o do dia local', () => {
        expect(monthOf('2026-12-01')).toBe('2026-12');
    });

    it('conta meses para trás atravessando o ano', () => {
        expect(monthsBefore('2026-12', 36)).toBe('2023-12');
        expect(monthsBefore('2026-02', 3)).toBe('2025-11');
        expect(monthsBefore('2026-01', 1)).toBe('2025-12');
    });
});

describe('qualidade do preço na foto ao vivo', () => {
    it('ativo sem cotação vai como missing e valor 0; renda fixa estimada vai como estimated', () => {
        const entries = monthlySnapshotEntriesOf(
            snapshotOf([
                holding({ assetId: 'btc', missingQuote: true, unitPrice: null, valueMinor: 999 }),
                holding({ kind: 'fixed_income', id: 't1', assetId: null, quantity: null, estimated: true, valueMinor: 500 })
            ])
        );

        expect(entries.map((entry) => [entry.assetId, entry.priceQuality, entry.valueMinor, entry.source])).toEqual([
            ['btc', 'missing', 0, 'live'],
            ['t1', 'estimated', 500, 'live']
        ]);
        expect(missingPriceCountOf(entries)).toBe(1);
    });

    it('o mesmo ativo de donos diferentes fica com a pior qualidade', () => {
        const entries = monthlySnapshotEntriesOf(snapshotOf([holding({ id: 'p1' }), holding({ id: 'p2', missingQuote: true })]));

        expect(entries[0]?.priceQuality).toBe('missing');
    });
});

describe('completeLiveEntries', () => {
    function entry(overrides: Partial<MonthlySnapshotEntry>): MonthlySnapshotEntry {
        return {
            assetId: 'a1',
            holdingKind: 'position',
            classId: 'c1',
            quantity: '1',
            price: '1',
            priceDate: null,
            valueMinor: 100,
            currency: 'BRL',
            source: 'live',
            priceQuality: 'exact',
            notClosing: false,
            ...overrides
        };
    }

    it('devolve a foto ao vivo sem linha missing; estimated não tira a completude', () => {
        const estimated: MonthlySnapshotEntry = entry({ assetId: 'a2', priceQuality: 'estimated' });
        expect(completeLiveEntries([entry({}), estimated])).toEqual([entry({}), estimated]);
        expect(completeLiveEntries([entry({}), entry({ priceQuality: 'missing' })])).toEqual([]);
    });

    it('mês só reconstruído não tem foto; linhas acrescentadas pela reconstrução ao mês da foto ficam de fora', () => {
        expect(completeLiveEntries([entry({ source: 'report' })])).toEqual([]);
        expect(completeLiveEntries([entry({ source: 'rebuilt' })])).toEqual([]);
        expect(completeLiveEntries([entry({}), entry({ assetId: 't1', source: 'rebuilt', priceQuality: 'missing' })])).toEqual([entry({})]);
    });

    it('valor desconhecido lido do banco cai no lado conservador', () => {
        expect(snapshotSourceOf('live')).toBe('live');
        expect(snapshotSourceOf('other')).toBe('rebuilt');
        expect(priceQualityOf('estimated')).toBe('estimated');
        expect(priceQualityOf('other')).toBe('missing');
    });
});

describe('photographedMonthEntriesOf', () => {
    function entry(overrides: Partial<MonthlySnapshotEntry>): MonthlySnapshotEntry {
        return {
            assetId: 'a1',
            holdingKind: 'position',
            classId: 'c1',
            quantity: '60',
            price: '40',
            priceDate: '2026-11-28',
            valueMinor: 240_000,
            currency: 'BRL',
            source: 'live',
            priceQuality: 'exact',
            notClosing: false,
            ...overrides
        };
    }

    const rebuilt: (overrides: Partial<MonthlySnapshotEntry>) => MonthlySnapshotEntry = (overrides: Partial<MonthlySnapshotEntry>) =>
        entry({ source: 'rebuilt', price: '35', valueMinor: 315_000, priceQuality: 'estimated', quantity: '90', ...overrides });

    it('ativo que a foto não tem entra inteiro; o que a foto tem com a mesma quantidade não entra', () => {
        const title: MonthlySnapshotEntry = rebuilt({ assetId: 't1', holdingKind: 'fixed_income', quantity: null });
        expect(photographedMonthEntriesOf([title, rebuilt({ quantity: '60' })], [entry({})])).toEqual([title]);
    });

    it('a diferença de quantidade entra como linha rebuilt avaliada pelo valor unitário da foto', () => {
        expect(photographedMonthEntriesOf([rebuilt({})], [entry({})])).toEqual([
            entry({ source: 'rebuilt', quantity: '30', valueMinor: 120_000 })
        ]);
        expect(photographedMonthEntriesOf([rebuilt({ quantity: '45' })], [entry({ priceQuality: 'estimated' })])).toEqual([
            entry({ source: 'rebuilt', quantity: '-15', valueMinor: -60_000, priceQuality: 'estimated' })
        ]);
        expect(photographedMonthEntriesOf([rebuilt({ quantity: '61' })], [entry({ quantity: '3', valueMinor: 100 })])).toEqual([
            entry({ source: 'rebuilt', quantity: '58', valueMinor: 1933 })
        ]);
    });

    it('sem preço na foto, sem quantidade, foto zerada ou reconstrução que não fecha: nenhum ajuste', () => {
        expect(photographedMonthEntriesOf([rebuilt({})], [entry({ priceQuality: 'missing', valueMinor: 0 })])).toEqual([]);
        expect(photographedMonthEntriesOf([rebuilt({})], [entry({ quantity: null })])).toEqual([]);
        expect(photographedMonthEntriesOf([rebuilt({ quantity: null })], [entry({})])).toEqual([]);
        expect(photographedMonthEntriesOf([rebuilt({})], [entry({ quantity: '0', valueMinor: 0 })])).toEqual([]);
        expect(photographedMonthEntriesOf([rebuilt({ notClosing: true })], [entry({})])).toEqual([]);
    });
});
