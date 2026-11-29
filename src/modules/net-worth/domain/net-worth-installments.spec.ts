import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/errors/app.error';
import {
    assertInstallmentFields,
    assertSeriesLinkable,
    countedMinorOn,
    estimateOf,
    linkBrokenOf,
    NO_DEBT_LINKS,
    suggestedSeriesOf
} from './net-worth-installments';
import { DebtEstimate, DebtLinks, NetWorthItem, NetWorthKind, NetWorthValue, SeriesCandidate, SeriesLink } from './net-worth.types';

const TODAY: string = '2026-11-29';
const SERIES_ID: string = 'series-1';
const BALANCE: NetWorthValue = { valueDate: '2026-08-29', valueMinor: 10_000_000, installmentsLeft: 100 };
const CHARGES: readonly string[] = ['2026-08-10', '2026-09-10', '2026-10-10', '2026-11-10'];

function debtOf(overrides: Partial<NetWorthItem> = {}): NetWorthItem {
    return {
        id: 'debt',
        kind: 'mortgage',
        name: null,
        holderUserId: null,
        endedOn: null,
        installmentMinor: 185_000,
        recurringSeriesId: SERIES_ID,
        values: [BALANCE],
        createdAt: new Date('2026-08-29T12:00:00Z'),
        ...overrides
    };
}

function linksOf(link: SeriesLink | null, today: string = TODAY): DebtLinks {
    return { today, series: new Map<string, SeriesLink>(link === null ? [] : [[SERIES_ID, link]]) };
}

const ACTIVE: DebtLinks = linksOf({ broken: false, chargeDates: CHARGES });

function candidateOf(id: string, min: number, max: number, overrides: Partial<SeriesCandidate> = {}): SeriesCandidate {
    return {
        id,
        name: id,
        status: 'suggested',
        cadence: 'monthly',
        typicalAmountMinor: Math.round((min + max) / 2),
        minAmountMinor: min,
        maxAmountMinor: max,
        ...overrides
    };
}

function codeOf(run: () => void): string | null {
    try {
        run();
        return null;
    } catch (error: unknown) {
        return error instanceof AppError ? `${error.code}:${String(error.meta?.['field'] ?? error.meta?.['reason'])}` : 'unexpected';
    }
}

describe('net worth installments', () => {
    it('dívida de R$ 100.000 com 100 parcelas e 3 cobranças depois do saldo estima R$ 97.000', () => {
        const estimate: DebtEstimate = estimateOf(debtOf(), BALANCE, TODAY, ACTIVE);

        expect(estimate).toEqual({
            informedMinor: 10_000_000,
            estimatedMinor: 9_700_000,
            paidInstallmentsSince: 3,
            installmentsLeftNow: 97,
            linkBroken: false
        });
        expect(countedMinorOn(debtOf(), TODAY, ACTIVE)).toBe(9_700_000);
    });

    it('cobrança no mesmo dia do saldo não conta; a do dia seguinte conta', () => {
        const links: DebtLinks = linksOf({ broken: false, chargeDates: ['2026-08-29', '2026-08-30'] });

        expect(estimateOf(debtOf(), BALANCE, TODAY, links).paidInstallmentsSince).toBe(1);
    });

    it('arredonda ao centavo, meio para cima', () => {
        const value: NetWorthValue = { valueDate: '2026-08-29', valueMinor: 100_001, installmentsLeft: 2 };

        expect(estimateOf(debtOf({ values: [value] }), value, TODAY, ACTIVE).estimatedMinor).toBe(0);
        const three: NetWorthValue = { valueDate: '2026-08-29', valueMinor: 100_001, installmentsLeft: 6 };
        expect(estimateOf(debtOf({ values: [three] }), three, TODAY, ACTIVE).estimatedMinor).toBe(50_001);
    });

    it('com mais cobranças do que parcelas restantes, o estimado é 0 e não fica negativo', () => {
        const value: NetWorthValue = { ...BALANCE, installmentsLeft: 2 };

        expect(estimateOf(debtOf({ values: [value] }), value, TODAY, ACTIVE)).toMatchObject({
            estimatedMinor: 0,
            installmentsLeftNow: 0,
            paidInstallmentsSince: 3
        });
    });

    it('sem cobrança depois do saldo não há estimativa', () => {
        const value: NetWorthValue = { ...BALANCE, valueDate: '2026-11-15' };

        expect(estimateOf(debtOf({ values: [value] }), value, TODAY, ACTIVE)).toMatchObject({
            estimatedMinor: null,
            paidInstallmentsSince: 0,
            installmentsLeftNow: 100
        });
    });

    it('sem installmentsLeft conta as parcelas pagas e não estima', () => {
        const value: NetWorthValue = { ...BALANCE, installmentsLeft: null };

        expect(estimateOf(debtOf({ values: [value] }), value, TODAY, ACTIVE)).toMatchObject({
            estimatedMinor: null,
            paidInstallmentsSince: 3,
            installmentsLeftNow: null
        });
    });

    it('sem conta ligada nunca estima', () => {
        const item: NetWorthItem = debtOf({ recurringSeriesId: null });

        expect(estimateOf(item, BALANCE, TODAY, ACTIVE)).toMatchObject({
            estimatedMinor: null,
            paidInstallmentsSince: 0,
            linkBroken: false
        });
        expect(countedMinorOn(item, TODAY, ACTIVE)).toBe(10_000_000);
    });

    it.each([
        ['365 dias', '2025-11-29', 9_700_000],
        ['366 dias', '2025-11-28', null]
    ] as const)('saldo informado há %s: estimado %s', (_label: string, valueDate: string, expected: number | null) => {
        const value: NetWorthValue = { ...BALANCE, valueDate };
        const links: DebtLinks = linksOf({ broken: false, chargeDates: ['2026-09-10', '2026-10-10', '2026-11-10'] });

        expect(estimateOf(debtOf({ values: [value] }), value, TODAY, links).estimatedMinor).toBe(expected);
    });

    it('ligação quebrada (encerrada, dispensada ou apagada) volta ao informado e avisa', () => {
        const stopped: DebtLinks = linksOf({ broken: true, chargeDates: CHARGES });
        const removed: DebtLinks = linksOf(null);

        expect(estimateOf(debtOf(), BALANCE, TODAY, stopped)).toMatchObject({ estimatedMinor: null, linkBroken: true });
        expect(linkBrokenOf(debtOf(), removed)).toBe(true);
        expect(countedMinorOn(debtOf(), TODAY, removed)).toBe(10_000_000);
        expect(linkBrokenOf(debtOf({ recurringSeriesId: null }), removed)).toBe(false);
    });

    it('cartão parcelado nunca estima, mesmo com série no item', () => {
        expect(estimateOf(debtOf({ kind: 'card_installments' }), BALANCE, TODAY, ACTIVE).estimatedMinor).toBeNull();
    });

    it('num ponto do passado conta só as cobranças até aquela data', () => {
        expect(countedMinorOn(debtOf(), '2026-10-01', ACTIVE)).toBe(9_900_000);
        expect(countedMinorOn(debtOf(), '2026-08-01', ACTIVE)).toBeNull();
        expect(countedMinorOn(debtOf(), TODAY, NO_DEBT_LINKS(TODAY))).toBe(10_000_000);
    });

    it('sugere as séries cuja faixa contém a parcela, a mais próxima primeiro, até 3', () => {
        const item: NetWorthItem = debtOf({ recurringSeriesId: null });
        const candidates: SeriesCandidate[] = [
            candidateOf('caixa', 180_000, 190_000, { typicalAmountMinor: 186_000 }),
            candidateOf('far', 100_000, 300_000),
            candidateOf('exact', 185_000, 185_000, { status: 'confirmed' }),
            candidateOf('dismissed', 180_000, 190_000, { status: 'dismissed' }),
            candidateOf('taken', 180_000, 190_000),
            candidateOf('cheap', 80_000, 95_000),
            candidateOf('another', 170_000, 200_000, { typicalAmountMinor: 180_000 })
        ];

        expect(suggestedSeriesOf(item, candidates, new Set<string>(['taken'])).map((series: SeriesCandidate) => series.id)).toEqual([
            'exact',
            'caixa',
            'another'
        ]);
        expect(suggestedSeriesOf(debtOf({ recurringSeriesId: null, installmentMinor: 90_000 }), candidates, new Set<string>())).toEqual([
            candidates[5]
        ]);
    });

    it.each([
        ['já ligada', { recurringSeriesId: SERIES_ID }],
        ['sem parcela', { recurringSeriesId: null, installmentMinor: null }],
        ['cartão parcelado', { recurringSeriesId: null, kind: 'card_installments' as NetWorthKind }],
        ['encerrada', { recurringSeriesId: null, endedOn: '2026-11-01' }],
        ['bem', { recurringSeriesId: null, kind: 'real_estate' as NetWorthKind }]
    ] as const)('não sugere série para dívida %s', (_label: string, overrides: Partial<NetWorthItem>) => {
        expect(suggestedSeriesOf(debtOf(overrides), [candidateOf('caixa', 180_000, 190_000)], new Set<string>())).toEqual([]);
    });

    it('só dívida aceita os campos de parcela, e cartão parcelado não aceita série', () => {
        expect(
            codeOf(() => {
                assertInstallmentFields('real_estate', { installmentMinor: 1 });
            })
        ).toBe('net_worth.installments_not_allowed:installmentMinor');
        expect(
            codeOf(() => {
                assertInstallmentFields('fgts', { installmentsLeft: 3 });
            })
        ).toBe('net_worth.installments_not_allowed:installmentsLeft');
        expect(
            codeOf(() => {
                assertInstallmentFields('vehicle', { recurringSeriesId: SERIES_ID });
            })
        ).toBe('net_worth.installments_not_allowed:recurringSeriesId');
        expect(
            codeOf(() => {
                assertInstallmentFields('card_installments', { recurringSeriesId: SERIES_ID });
            })
        ).toBe('net_worth.installments_not_allowed:recurringSeriesId');
        expect(
            codeOf(() => {
                assertInstallmentFields('real_estate', { installmentMinor: null, recurringSeriesId: null });
            })
        ).toBeNull();
        expect(
            codeOf(() => {
                assertInstallmentFields('card_installments', { installmentMinor: 1, installmentsLeft: 3 });
            })
        ).toBeNull();
        expect(
            codeOf(() => {
                assertInstallmentFields('mortgage', { installmentMinor: 1, recurringSeriesId: SERIES_ID });
            })
        ).toBeNull();
    });

    it('só liga série que existe, não foi encerrada nem dispensada e não paga outra dívida', () => {
        const series: SeriesCandidate = candidateOf(SERIES_ID, 1, 2);

        expect(
            codeOf(() => {
                assertSeriesLinkable(SERIES_ID, null, false);
            })
        ).toBe('net_worth.series_not_linkable:not_found');
        expect(
            codeOf(() => {
                assertSeriesLinkable(SERIES_ID, { ...series, status: 'stopped' }, false);
            })
        ).toBe('net_worth.series_not_linkable:stopped');
        expect(
            codeOf(() => {
                assertSeriesLinkable(SERIES_ID, { ...series, status: 'dismissed' }, false);
            })
        ).toBe('net_worth.series_not_linkable:dismissed');
        expect(
            codeOf(() => {
                assertSeriesLinkable(SERIES_ID, series, true);
            })
        ).toBe('net_worth.series_not_linkable:already_linked');
        expect(
            codeOf(() => {
                assertSeriesLinkable(SERIES_ID, { ...series, status: 'confirmed' }, false);
            })
        ).toBeNull();
    });
});
