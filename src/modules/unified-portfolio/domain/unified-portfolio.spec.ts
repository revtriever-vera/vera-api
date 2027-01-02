import { describe, expect, it } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { InvestmentBalance } from '../../investment-balances/services/investment-balances.service';
import { GroupedHolding } from '../../portfolio/services/holding-groups.service';
import { buildUnifiedPortfolio } from './unified-portfolio';

function makeHolding(overrides: Partial<GroupedHolding> = {}): GroupedHolding {
    return {
        kind: 'position',
        id: IdUtil.newId(),
        group: 'stocks',
        name: 'Itau Unibanco',
        symbol: 'ITUB4',
        bank: null,
        product: null,
        assetId: IdUtil.newId(),
        classId: IdUtil.newId(),
        market: 'B3',
        quantity: '1000',
        unitPrice: '28',
        priceCurrency: 'BRL',
        nativeValueMinor: 2_800_000,
        nativeCurrency: 'BRL',
        valueMinor: 2_800_000,
        valueDate: '2027-01-02',
        valueSource: 'quote',
        missingQuote: false,
        stale: false,
        missingRate: false,
        estimated: false,
        matured: false,
        indexDataMissing: false,
        ...overrides
    };
}

function makeBalance(overrides: Partial<InvestmentBalance> = {}): InvestmentBalance {
    return {
        id: IdUtil.newId(),
        group: 'stocks',
        currency: 'BRL',
        source: 'manual',
        isGroupTotal: false,
        name: null,
        bank: null,
        product: null,
        uncertain: false,
        valueMinor: 3_000_000,
        valueDate: '2027-01-02',
        replaces: null,
        ...overrides
    };
}

describe('buildUnifiedPortfolio', () => {
    it('counts a R$ 28k position corrected to R$ 30k as R$ 30k, not R$ 58k, and restores R$ 28k when removed', () => {
        const position = makeHolding({ valueMinor: 2_800_000, nativeValueMinor: 2_800_000 });
        const override = makeBalance({
            group: 'stocks',
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: position.id }
        });

        const withOverride = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [position],
            balances: [override]
        });

        expect(withOverride.totalMinor).toBe(3_000_000);
        const stocks = withOverride.groups.find((group) => group.group === 'stocks')!;
        expect(stocks.valueMinor).toBe(3_000_000);
        expect(stocks.shareBps).toBe(10000);
        expect(stocks.items).toHaveLength(1);
        expect(stocks.items[0]).toMatchObject({
            kind: 'balance',
            id: override.id,
            name: 'Itau Unibanco',
            symbol: 'ITUB4',
            valueMinor: 3_000_000,
            replaces: { kind: 'position', id: position.id }
        });
        expect(stocks.replacedItems).toEqual([
            {
                kind: 'position',
                id: position.id,
                name: 'Itau Unibanco',
                symbol: 'ITUB4',
                valueMinor: 2_800_000,
                valueDate: '2027-01-02',
                replacedBy: 'item_balance',
                replacedByBalanceId: override.id
            }
        ]);

        const withoutOverride = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [position],
            balances: []
        });

        expect(withoutOverride.totalMinor).toBe(2_800_000);
        const restoredStocks = withoutOverride.groups.find((group) => group.group === 'stocks')!;
        expect(restoredStocks.items).toHaveLength(1);
        expect(restoredStocks.items[0]).toMatchObject({ kind: 'position', id: position.id, valueMinor: 2_800_000 });
        expect(restoredStocks.replacedItems).toEqual([]);
    });

    it('suppresses a holding globally even if its class moved to another group after the override balance was created', () => {
        const position = makeHolding({ group: 'international', valueMinor: 1_000_000 });
        const override = makeBalance({
            group: 'stocks',
            valueMinor: 1_200_000,
            replaces: { kind: 'position', id: position.id }
        });

        const result = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [position],
            balances: [override]
        });

        expect(result.totalMinor).toBe(1_200_000);
        expect(result.groups.find((group) => group.group === 'international')?.items).toEqual([]);
        expect(result.groups.find((group) => group.group === 'stocks')?.replacedItems).toHaveLength(1);
    });

    it('replaces all holdings in a group with an active group total while keeping subsequent contributions', () => {
        const itub = makeHolding({ symbol: 'ITUB4', valueMinor: 1_000_000 });
        const petr = makeHolding({ symbol: 'PETR4', name: 'Petrobras', valueMinor: 1_800_000 });
        const total = makeBalance({ group: 'stocks', valueMinor: 3_500_000, isGroupTotal: true });
        const contribution = makeBalance({ group: 'stocks', valueMinor: 200_000, source: 'contribution', isGroupTotal: false });

        const result = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [itub, petr],
            balances: [total, contribution]
        });

        const stocks = result.groups.find((group) => group.group === 'stocks')!;
        expect(result.totalMinor).toBe(3_700_000);
        expect(stocks.hasGroupTotal).toBe(true);
        expect(stocks.items.map((item) => item.id)).toEqual([total.id, contribution.id]);
        expect(stocks.replacedItems).toEqual([
            expect.objectContaining({ id: petr.id, replacedBy: 'group_total', replacedByBalanceId: total.id }),
            expect.objectContaining({ id: itub.id, replacedBy: 'group_total', replacedByBalanceId: total.id })
        ]);
    });

    it('sums the prototype portfolio across all five groups to R$ 62.400,00 without double-counting', () => {
        const imab = makeHolding({ group: 'fixed_income', symbol: 'IMAB11', name: 'IMAB11', valueMinor: 800_000 });
        const cdb = makeHolding({
            kind: 'fixed_income',
            group: 'fixed_income',
            symbol: null,
            name: 'CDB Banco',
            bank: 'Banco A',
            product: 'cdb',
            assetId: null,
            market: null,
            quantity: null,
            unitPrice: null,
            priceCurrency: null,
            valueSource: 'curve',
            valueMinor: 1_200_000,
            nativeValueMinor: 1_200_000
        });
        const rfBalance = makeBalance({ group: 'fixed_income', name: 'Tesouro Selic', valueMinor: 1_120_000 });
        const stocksPos = makeHolding({ group: 'stocks', symbol: 'ITUB4', valueMinor: 1_000_000 });
        const fiiPos = makeHolding({ group: 'real_estate_funds', symbol: 'HGLG11', name: 'CSHG Logistica', valueMinor: 620_000 });
        const usPos = makeHolding({
            group: 'international',
            symbol: 'VOO',
            name: 'Vanguard S&P 500',
            market: 'US',
            nativeCurrency: 'USD',
            nativeValueMinor: 200_000,
            valueMinor: 1_084_000
        });
        const cryptoBalance = makeBalance({ group: 'crypto', name: 'Bitcoin', valueMinor: 416_000 });

        const result = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: { brlPerUnit: '5.42', date: '2027-01-02', source: 'bcb-ptax' },
            holdings: [imab, cdb, stocksPos, fiiPos, usPos],
            balances: [rfBalance, cryptoBalance]
        });

        expect(result.empty).toBe(false);
        expect(result.currency).toBe('BRL');
        expect(result.totalMinor).toBe(6_240_000);
        expect(result.groups.map((group) => [group.group, group.valueMinor])).toEqual([
            ['fixed_income', 3_120_000],
            ['stocks', 1_000_000],
            ['real_estate_funds', 620_000],
            ['international', 1_084_000],
            ['crypto', 416_000]
        ]);
        expect(result.groups.reduce((sum, group) => sum + group.shareBps, 0)).toBe(10000);
    });

    it('computes quality counters only over active counted items and handles empty portfolios', () => {
        const missing = makeHolding({ valueMinor: 0, nativeValueMinor: 0, missingQuote: true, valueDate: null });
        const override = makeBalance({
            group: 'stocks',
            valueMinor: 500_000,
            uncertain: true,
            replaces: { kind: 'position', id: missing.id }
        });

        const overridden = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [missing],
            balances: [override]
        });
        expect(overridden.quality).toEqual({
            missingQuotes: 0,
            staleQuotes: 0,
            missingRates: 0,
            estimatedFixedIncome: 0,
            indexDataMissing: 0,
            uncertainBalances: 1
        });

        const empty = buildUnifiedPortfolio({ asOf: '2027-01-02', usdRate: null, holdings: [], balances: [] });
        expect(empty.empty).toBe(true);
        expect(empty.totalMinor).toBe(0);
        expect(empty.groups.every((group) => group.valueMinor === 0 && group.shareBps === 0)).toBe(true);
    });

    it('drops a replacement balance when its position or title is sold or deleted and does not revive it on rebuy', () => {
        const originalPosition = makeHolding({ valueMinor: 2_800_000, nativeValueMinor: 2_800_000 });
        const override = makeBalance({
            group: 'stocks',
            valueMinor: 3_000_000,
            uncertain: true,
            replaces: { kind: 'position', id: originalPosition.id }
        });
        const deletedTitleOverride = makeBalance({
            group: 'fixed_income',
            valueMinor: 1_500_000,
            uncertain: true,
            replaces: { kind: 'fixed_income', id: IdUtil.newId() }
        });

        const afterExit = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [],
            balances: [override, deletedTitleOverride]
        });

        expect(afterExit.empty).toBe(true);
        expect(afterExit.totalMinor).toBe(0);
        expect(afterExit.quality.uncertainBalances).toBe(0);
        expect(afterExit.groups.every((group) => group.items.length === 0 && group.valueMinor === 0)).toBe(true);

        const reboughtPosition = makeHolding({
            assetId: originalPosition.assetId,
            quantity: '500',
            valueMinor: 1_400_000,
            nativeValueMinor: 1_400_000
        });
        const afterRebuy = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [reboughtPosition],
            balances: [override]
        });

        expect(afterRebuy.totalMinor).toBe(1_400_000);
        const stocks = afterRebuy.groups.find((group) => group.group === 'stocks')!;
        expect(stocks.items).toHaveLength(1);
        expect(stocks.items[0]).toMatchObject({ kind: 'position', id: reboughtPosition.id, valueMinor: 1_400_000 });
        expect(stocks.replacedItems).toEqual([]);
    });

    it('keeps a matured title in the total like the current snapshot and drops its override once redeemed', () => {
        const maturedTitle = makeHolding({
            kind: 'fixed_income',
            group: 'fixed_income',
            symbol: null,
            name: 'CDB Vencido',
            bank: 'Banco A',
            product: 'cdb',
            assetId: null,
            market: null,
            quantity: null,
            unitPrice: null,
            priceCurrency: null,
            valueSource: 'curve',
            valueMinor: 1_120_000,
            nativeValueMinor: 1_120_000,
            matured: true
        });
        const titleOverride = makeBalance({
            group: 'fixed_income',
            valueMinor: 1_200_000,
            replaces: { kind: 'fixed_income', id: maturedTitle.id }
        });

        const maturedSnapshot = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [maturedTitle],
            balances: []
        });
        expect(maturedSnapshot.totalMinor).toBe(1_120_000);
        expect(maturedSnapshot.groups.find((group) => group.group === 'fixed_income')?.items[0]).toMatchObject({
            kind: 'fixed_income',
            id: maturedTitle.id,
            matured: true,
            valueMinor: 1_120_000
        });

        const overriddenMatured = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [maturedTitle],
            balances: [titleOverride]
        });
        expect(overriddenMatured.totalMinor).toBe(1_200_000);

        const afterRedeem = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [],
            balances: [titleOverride]
        });
        expect(afterRedeem.empty).toBe(true);
        expect(afterRedeem.totalMinor).toBe(0);
    });
});
