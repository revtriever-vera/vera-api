import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/errors/app.error';
import {
    assertInformedValue,
    assertNotFuture,
    assertRoomForActive,
    byKindOrder,
    informedOn,
    isStale,
    sideOf,
    totalsOn,
    valueOn
} from './net-worth-rules';
import { NetWorthItem, NetWorthKind, NetWorthValue } from './net-worth.types';

function itemOf(
    kind: NetWorthKind,
    values: readonly NetWorthValue[],
    endedOn: string | null = null,
    createdAt: string = '2026-01-01'
): NetWorthItem {
    return {
        id: `${kind}-${createdAt}`,
        kind,
        name: null,
        holderUserId: null,
        endedOn,
        installmentMinor: null,
        recurringSeriesId: null,
        values,
        createdAt: new Date(`${createdAt}T12:00:00Z`)
    };
}

function codeOf(run: () => void): string | null {
    try {
        run();
        return null;
    } catch (error: unknown) {
        return error instanceof AppError ? error.code : 'unexpected';
    }
}

const HISTORY: readonly NetWorthValue[] = [
    { valueDate: '2026-03-10', valueMinor: 100, installmentsLeft: null },
    { valueDate: '2026-06-01', valueMinor: 200, installmentsLeft: null },
    { valueDate: '2026-09-15', valueMinor: 300, installmentsLeft: null }
];

describe('net worth rules', () => {
    it.each([
        ['fgts', 'asset'],
        ['pension_pgbl', 'asset'],
        ['pension_vgbl', 'asset'],
        ['real_estate', 'asset'],
        ['vehicle', 'asset'],
        ['other_asset', 'asset'],
        ['mortgage', 'debt'],
        ['vehicle_loan', 'debt'],
        ['personal_loan', 'debt'],
        ['card_installments', 'debt'],
        ['other_debt', 'debt']
    ] as const)('o lado de %s é %s', (kind: NetWorthKind, side: string) => {
        expect(sideOf(kind)).toBe(side);
    });

    it.each([
        ['2026-03-09', null],
        ['2026-03-10', 100],
        ['2026-05-31', 100],
        ['2026-06-01', 200],
        ['2026-12-31', 300]
    ] as const)('em %s vale o último valor informado até a data (%s)', (date: string, expected: number | null) => {
        expect(valueOn(itemOf('fgts', HISTORY), date)?.valueMinor ?? null).toBe(expected);
    });

    it('para de contar a partir de endedOn, inclusive, e conta até a véspera', () => {
        const ended: NetWorthItem = itemOf('vehicle', HISTORY, '2026-10-20');

        expect(valueOn(ended, '2026-10-19')?.valueMinor).toBe(300);
        expect(valueOn(ended, '2026-10-20')).toBeNull();
        expect(valueOn(ended, '2026-11-01')).toBeNull();
    });

    it.each([
        ['fgts', '2026-06-01', '2026-08-30', false],
        ['fgts', '2026-06-01', '2026-08-31', true],
        ['pension_vgbl', '2026-06-01', '2026-08-31', true],
        ['mortgage', '2026-06-01', '2026-08-31', true],
        ['card_installments', '2026-06-01', '2026-08-30', false],
        ['real_estate', '2026-06-01', '2026-08-31', false],
        ['real_estate', '2025-06-01', '2026-06-01', false],
        ['real_estate', '2025-06-01', '2026-06-02', true],
        ['vehicle', '2025-06-01', '2026-06-02', true],
        ['other_asset', '2025-06-01', '2026-06-01', false]
    ] as const)(
        '%s informado em %s está desatualizado em %s: %s',
        (kind: NetWorthKind, valueDate: string, today: string, stale: boolean) => {
            expect(isStale(itemOf(kind, [{ valueDate, valueMinor: 1, installmentsLeft: null }]), today)).toBe(stale);
        }
    );

    it('item encerrado nunca aparece como desatualizado', () => {
        expect(
            isStale(itemOf('fgts', [{ valueDate: '2025-01-01', valueMinor: 1, installmentsLeft: null }], '2025-02-01'), '2026-06-01')
        ).toBe(false);
    });

    it('soma bens e dívidas que contam na data, convertidos, e ignora o que encerrou ou ainda não tinha valor', () => {
        const items: NetWorthItem[] = [
            itemOf('real_estate', [{ valueDate: '2026-01-01', valueMinor: 40_000_000, installmentsLeft: null }]),
            itemOf('fgts', [{ valueDate: '2026-01-01', valueMinor: 3_000_000, installmentsLeft: null }]),
            itemOf('mortgage', [{ valueDate: '2026-01-01', valueMinor: 25_000_000, installmentsLeft: null }]),
            itemOf('vehicle', [{ valueDate: '2026-01-01', valueMinor: 5_000_000, installmentsLeft: null }], '2026-02-01'),
            itemOf('personal_loan', [{ valueDate: '2026-04-01', valueMinor: 1_000_000, installmentsLeft: null }])
        ];

        expect(totalsOn(items, '2026-03-01', (minor: number): number => minor, informedOn)).toEqual({
            assetsMinor: 43_000_000,
            debtsMinor: 25_000_000
        });
        expect(totalsOn(items, '2026-03-01', (minor: number): number => minor / 2, informedOn)).toEqual({
            assetsMinor: 21_500_000,
            debtsMinor: 12_500_000
        });
    });

    it('ordena por tipo (FGTS, imóvel, carro, previdência, outros bens, dívidas) e depois pela criação', () => {
        const items: NetWorthItem[] = [
            itemOf('mortgage', HISTORY),
            itemOf('pension_pgbl', HISTORY),
            itemOf('real_estate', HISTORY, null, '2026-02-01'),
            itemOf('fgts', HISTORY),
            itemOf('real_estate', HISTORY, null, '2026-01-01')
        ];

        expect([...items].sort(byKindOrder).map((item: NetWorthItem): string => item.id)).toEqual([
            'fgts-2026-01-01',
            'real_estate-2026-01-01',
            'real_estate-2026-02-01',
            'pension_pgbl-2026-01-01',
            'mortgage-2026-01-01'
        ]);
    });

    it('recusa valor zero ou negativo, data no futuro e o 51º item ativo', () => {
        expect(
            codeOf(() => {
                assertInformedValue(0, '2026-06-01', '2026-06-01');
            })
        ).toBe('net_worth.value_not_positive');
        expect(
            codeOf(() => {
                assertInformedValue(-1, '2026-06-01', '2026-06-01');
            })
        ).toBe('net_worth.value_not_positive');
        expect(
            codeOf(() => {
                assertInformedValue(1, '2026-06-02', '2026-06-01');
            })
        ).toBe('net_worth.date_in_future');
        expect(
            codeOf(() => {
                assertNotFuture('endedOn', '2026-06-01', '2026-06-01');
            })
        ).toBeNull();
        expect(
            codeOf(() => {
                assertRoomForActive(49);
            })
        ).toBeNull();
        expect(
            codeOf(() => {
                assertRoomForActive(50);
            })
        ).toBe('net_worth.limit_reached');
    });
});
