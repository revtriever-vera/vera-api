import { describe, expect, it } from 'vitest';
import { NetWorthItem } from '../domain/net-worth.types';
import { NetWorthOverview } from '../validation/net-worth.schemas';
import { NO_DEBT_LINKS } from '../domain/net-worth-installments';
import { DebtContext, toBaseOf, toOverview } from './net-worth-view.mapper';

const NO_DEBTS: DebtContext = { links: NO_DEBT_LINKS('2026-11-28'), candidates: [], takenSeriesIds: new Set<string>() };

const INVESTMENTS: { included: boolean; valueMinor: number; missingQuotes: number } = {
    included: true,
    valueMinor: 4_000_000,
    missingQuotes: 0
};

function items(): NetWorthItem[] {
    return [
        {
            id: 'home',
            kind: 'real_estate',
            name: 'Apartamento',
            holderUserId: null,
            endedOn: null,
            installmentMinor: null,
            recurringSeriesId: null,
            values: [{ valueDate: '2026-11-01', valueMinor: 40_000_000, installmentsLeft: null }],
            createdAt: new Date('2026-11-01T12:00:00Z')
        },
        {
            id: 'loan',
            kind: 'mortgage',
            name: null,
            holderUserId: null,
            endedOn: null,
            installmentMinor: null,
            recurringSeriesId: null,
            values: [{ valueDate: '2026-11-01', valueMinor: 25_000_000, installmentsLeft: null }],
            createdAt: new Date('2026-11-01T12:00:00Z')
        }
    ];
}

describe('net worth view mapper', () => {
    it('em BRL soma investimentos e bens e tira as dívidas', () => {
        const overview: NetWorthOverview = toOverview(
            items(),
            INVESTMENTS,
            { baseCurrency: 'BRL', brlPerUnit: null },
            '2026-11-28',
            NO_DEBTS
        );

        expect(overview).toMatchObject({ netMinor: 19_000_000, assetsMinor: 40_000_000, debtsMinor: 25_000_000, missingRate: false });
        expect(overview.items.map((item) => [item.id, item.side, item.valueMinor, item.nativeValueMinor, item.stale])).toEqual([
            ['home', 'asset', 40_000_000, 40_000_000, false],
            ['loan', 'debt', 25_000_000, 25_000_000, false]
        ]);
    });

    it('em USD converte cada item pela cotação do dólar, com arredondamento meio para cima', () => {
        const overview: NetWorthOverview = toOverview(
            items(),
            INVESTMENTS,
            { baseCurrency: 'USD', brlPerUnit: '5.42' },
            '2026-11-28',
            NO_DEBTS
        );

        expect(overview.assetsMinor).toBe(7_380_074);
        expect(overview.debtsMinor).toBe(4_612_546);
        expect(overview.netMinor).toBe(4_000_000 + 7_380_074 - 4_612_546);
        expect(overview.items[0]?.nativeValueMinor).toBe(40_000_000);
    });

    it('sem cotação do dólar numa conta em USD, os itens valem 0 e o aviso sobe', () => {
        const overview: NetWorthOverview = toOverview(
            items(),
            INVESTMENTS,
            { baseCurrency: 'USD', brlPerUnit: null },
            '2026-11-28',
            NO_DEBTS
        );

        expect(overview).toMatchObject({ netMinor: 4_000_000, assetsMinor: 0, debtsMinor: 0, missingRate: true });
        expect(toBaseOf({ baseCurrency: 'USD', brlPerUnit: '0' })(100)).toBe(0);
    });
});
