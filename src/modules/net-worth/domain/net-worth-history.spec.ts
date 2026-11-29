import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/errors/app.error';
import {
    assertHistoryMonths,
    changesBetween,
    historyPointsOf,
    historyWindowOf,
    MonthInvestments,
    NetWorthHistoryInput,
    NetWorthHistoryPoint,
    StopConversion
} from './net-worth-history';
import { informedOn } from './net-worth-rules';
import { NetWorthItem, NetWorthKind, NetWorthValue } from './net-worth.types';

const BRL: StopConversion = { toBase: (minor: number): number => minor, missingRate: false };
const WINDOW: string[] = ['2026-09', '2026-10', '2026-11'];

function itemOf(id: string, kind: NetWorthKind, values: readonly NetWorthValue[], endedOn: string | null = null): NetWorthItem {
    return {
        id,
        kind,
        name: id,
        holderUserId: null,
        endedOn,
        installmentMinor: null,
        recurringSeriesId: null,
        values,
        createdAt: new Date('2026-01-01T12:00:00Z')
    };
}

function inputOf(overrides: Partial<NetWorthHistoryInput>): NetWorthHistoryInput {
    return {
        months: WINDOW,
        items: [],
        investments: new Map<string, MonthInvestments>(),
        investmentsAlwaysZero: false,
        conversionOf: (): StopConversion => BRL,
        countedOn: informedOn,
        ...overrides
    };
}

function byMonth(points: readonly NetWorthHistoryPoint[]): Map<string, NetWorthHistoryPoint> {
    return new Map<string, NetWorthHistoryPoint>(
        points.map((point: NetWorthHistoryPoint): [string, NetWorthHistoryPoint] => [point.month, point])
    );
}

function codeOf(run: () => void): string | null {
    try {
        run();
        return null;
    } catch (error: unknown) {
        return error instanceof AppError ? error.code : 'unexpected';
    }
}

describe('historyWindowOf', () => {
    it.each([
        { today: '2026-11-28', months: 12, first: '2025-12', last: '2026-11' },
        { today: '2026-11-01', months: 12, first: '2025-11', last: '2026-10' },
        { today: '2026-01-15', months: 3, first: '2025-11', last: '2026-01' },
        { today: '2026-11-02', months: 1, first: '2026-11', last: '2026-11' }
    ])('em $today com $months meses vai de $first a $last', ({ today, months, first, last }) => {
        const window: string[] = historyWindowOf(today, months);

        expect(window).toHaveLength(months);
        expect([window[0], window.at(-1)]).toEqual([first, last]);
    });
});

describe('assertHistoryMonths', () => {
    it.each([
        { months: 0, code: 'net_worth.history_months_out_of_range' },
        { months: 1, code: null },
        { months: 36, code: null },
        { months: 37, code: 'net_worth.history_months_out_of_range' }
    ])('$months meses: $code', ({ months, code }) => {
        expect(
            codeOf(() => {
                assertHistoryMonths(months);
            })
        ).toBe(code);
    });
});

describe('historyPointsOf', () => {
    it('mês sem foto entre dois com foto é lacuna nos investimentos e no líquido, com bens e dívidas preenchidos', () => {
        const items: NetWorthItem[] = [
            itemOf('casa', 'real_estate', [{ valueDate: '2026-08-10', valueMinor: 40_000_000, installmentsLeft: null }]),
            itemOf('financiamento', 'mortgage', [{ valueDate: '2026-08-10', valueMinor: 25_000_000, installmentsLeft: null }])
        ];
        const investments: Map<string, MonthInvestments> = new Map([
            ['2026-09', { totalMinor: 4_000_000, estimated: false }],
            ['2026-11', { totalMinor: 4_100_000, estimated: true }]
        ]);

        const points: Map<string, NetWorthHistoryPoint> = byMonth(historyPointsOf(inputOf({ items, investments })));

        expect(points.get('2026-09')).toMatchObject({ investmentsMinor: 4_000_000, netMinor: 19_000_000, investmentsEstimated: false });
        expect(points.get('2026-10')).toMatchObject({
            investmentsMinor: null,
            netMinor: null,
            assetsMinor: 40_000_000,
            debtsMinor: 25_000_000,
            investmentsEstimated: false
        });
        expect(points.get('2026-11')).toMatchObject({ investmentsMinor: 4_100_000, netMinor: 19_100_000, investmentsEstimated: true });
    });

    it('imóvel com primeiro valor em 15/10 não conta em outubro, conta em novembro e entra só em novembro', () => {
        const items: NetWorthItem[] = [
            itemOf('casa', 'real_estate', [{ valueDate: '2026-10-15', valueMinor: 40_000_000, installmentsLeft: null }])
        ];
        const investments: Map<string, MonthInvestments> = new Map([['2026-10', { totalMinor: 100, estimated: false }]]);

        const points: Map<string, NetWorthHistoryPoint> = byMonth(historyPointsOf(inputOf({ items, investments })));

        expect([...points.keys()]).toEqual(['2026-10', '2026-11']);
        expect(points.get('2026-10')).toMatchObject({ assetsMinor: 0, added: [], ended: [] });
        expect(points.get('2026-11')?.assetsMinor).toBe(40_000_000);
        expect(points.get('2026-11')?.added).toEqual([
            { itemId: 'casa', kind: 'real_estate', side: 'asset', name: 'casa', valueMinor: 40_000_000 }
        ]);
    });

    it('item com endedOn em 20/10 conta em outubro, não em novembro, e sai em novembro com o último valor', () => {
        const items: NetWorthItem[] = [
            itemOf('carro', 'vehicle', [{ valueDate: '2026-08-01', valueMinor: 6_000_000, installmentsLeft: null }], '2026-10-20')
        ];

        const points: Map<string, NetWorthHistoryPoint> = byMonth(historyPointsOf(inputOf({ items, investmentsAlwaysZero: true })));

        expect(points.get('2026-10')).toMatchObject({ assetsMinor: 6_000_000, ended: [] });
        expect(points.get('2026-11')).toMatchObject({ assetsMinor: 0, netMinor: 0, added: [] });
        expect(points.get('2026-11')?.ended).toEqual([
            { itemId: 'carro', kind: 'vehicle', side: 'asset', name: 'carro', valueMinor: 6_000_000 }
        ]);
    });

    it('sem investimento nenhum, os investimentos valem 0 e o líquido vem em todos os pontos', () => {
        const items: NetWorthItem[] = [
            itemOf('fgts', 'fgts', [{ valueDate: '2026-08-01', valueMinor: 1_000_000, installmentsLeft: null }]),
            itemOf('emprestimo', 'personal_loan', [{ valueDate: '2026-08-01', valueMinor: 300_000, installmentsLeft: null }])
        ];

        const points: NetWorthHistoryPoint[] = historyPointsOf(inputOf({ items, investmentsAlwaysZero: true }));

        expect(points.map((point: NetWorthHistoryPoint) => [point.investmentsMinor, point.netMinor])).toEqual([
            [0, 700_000],
            [0, 700_000],
            [0, 700_000]
        ]);
    });

    it('meses em que nada conta antes do primeiro item ou foto não viram ponto; sem nada, a série é vazia', () => {
        const items: NetWorthItem[] = [
            itemOf('fgts', 'fgts', [{ valueDate: '2026-11-28', valueMinor: 1_000_000, installmentsLeft: null }])
        ];

        expect(historyPointsOf(inputOf({ items, investmentsAlwaysZero: true }))).toEqual([]);
        expect(
            historyPointsOf(inputOf({ investments: new Map([['2026-10', { totalMinor: 5, estimated: false }]]) })).map((p) => p.month)
        ).toEqual(['2026-10', '2026-11']);
    });

    it('o primeiro ponto compara com o mês anterior à janela: item antigo não aparece como entrada', () => {
        const items: NetWorthItem[] = [
            itemOf('antigo', 'fgts', [{ valueDate: '2025-01-01', valueMinor: 1_000, installmentsLeft: null }]),
            itemOf('novo', 'fgts', [{ valueDate: '2026-08-15', valueMinor: 2_000, installmentsLeft: null }])
        ];

        const first: NetWorthHistoryPoint | undefined = historyPointsOf(inputOf({ items, investmentsAlwaysZero: true }))[0];

        expect(first?.added.map((change) => change.itemId)).toEqual(['novo']);
    });

    it('converte os itens de cada mês pela conversão daquele mês e marca o mês sem cotação', () => {
        const items: NetWorthItem[] = [
            itemOf('casa', 'real_estate', [{ valueDate: '2026-08-01', valueMinor: 5_000, installmentsLeft: null }])
        ];
        const conversionOf = (month: string): StopConversion =>
            month === '2026-10'
                ? { toBase: (): number => 0, missingRate: true }
                : { toBase: (minor: number): number => minor / 5, missingRate: false };

        const points: NetWorthHistoryPoint[] = historyPointsOf(inputOf({ items, investmentsAlwaysZero: true, conversionOf }));

        expect(points.map((point: NetWorthHistoryPoint) => [point.assetsMinor, point.missingRate])).toEqual([
            [1_000, false],
            [0, true],
            [1_000, false]
        ]);
    });
});

describe('changesBetween', () => {
    it('lista bens antes das dívidas e ignora o que contava nas duas datas', () => {
        const items: NetWorthItem[] = [
            itemOf('divida', 'other_debt', [{ valueDate: '2026-11-10', valueMinor: 300, installmentsLeft: null }]),
            itemOf('casa', 'real_estate', [{ valueDate: '2026-11-10', valueMinor: 100, installmentsLeft: null }]),
            itemOf('fgts', 'fgts', [{ valueDate: '2026-01-10', valueMinor: 50, installmentsLeft: null }])
        ];

        const changes = changesBetween(items, '2026-11-01', '2026-11-28', (minor: number): number => minor);

        expect(changes.added.map((change) => [change.itemId, change.side])).toEqual([
            ['casa', 'asset'],
            ['divida', 'debt']
        ]);
        expect(changes.ended).toEqual([]);
    });
});
