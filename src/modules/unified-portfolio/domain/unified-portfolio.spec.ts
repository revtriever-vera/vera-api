import { describe, expect, it } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { BalanceRecord, InvestmentBalance } from '../../investment-balances/services/investment-balances.service';
import { GroupedHolding, HoldingSnapshot } from '../../portfolio/services/holding-groups.service';
import { buildUnifiedPortfolio } from './unified-portfolio';

function makeHolding(overrides: Partial<GroupedHolding> = {}): GroupedHolding {
    const kind = overrides.kind ?? 'position';
    const quantity = overrides.quantity === undefined ? '1000' : overrides.quantity;
    const defaultSnapshot: HoldingSnapshot =
        kind === 'fixed_income'
            ? { kind: 'fixed_income', appliedMinor: 1_000_000, appliedAt: '2026-06-01', currency: 'BRL' }
            : { kind: 'position', quantity: quantity ?? '1000', averagePrice: null };
    return {
        kind,
        id: IdUtil.newId(),
        group: 'stocks',
        name: 'Itau Unibanco',
        symbol: 'ITUB4',
        bank: null,
        product: null,
        assetId: IdUtil.newId(),
        classId: IdUtil.newId(),
        market: 'B3',
        quantity,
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
        snapshot: defaultSnapshot,
        ...overrides
    };
}

function makeRecord(overrides: Partial<InvestmentBalance> = {}, snapshot: HoldingSnapshot | null = null): BalanceRecord {
    return {
        balance: {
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
        },
        snapshot
    };
}

describe('buildUnifiedPortfolio', () => {
    it('counts a R$ 28k position corrected to R$ 30k as R$ 30k, not R$ 58k, and restores R$ 28k when removed', () => {
        const position = makeHolding({ valueMinor: 2_800_000, nativeValueMinor: 2_800_000 });
        const override = makeRecord(
            {
                group: 'stocks',
                valueMinor: 3_000_000,
                replaces: { kind: 'position', id: position.id }
            },
            position.snapshot
        );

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
            id: override.balance.id,
            group: 'stocks',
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
                missingQuote: false,
                missingRate: false,
                replacedBy: 'item_balance',
                replacedByBalanceId: override.balance.id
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

    it('follows the target current group after a class move and yields to a group total active on that current group', () => {
        const position = makeHolding({ group: 'fixed_income', valueMinor: 2_800_000 });
        const override = makeRecord(
            {
                group: 'stocks',
                valueMinor: 3_000_000,
                replaces: { kind: 'position', id: position.id }
            },
            position.snapshot
        );

        const moved = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [position],
            balances: [override]
        });

        expect(moved.totalMinor).toBe(3_000_000);
        expect(moved.groups.find((group) => group.group === 'stocks')?.items).toEqual([]);
        expect(moved.groups.find((group) => group.group === 'stocks')?.replacedItems).toEqual([]);
        const rfMoved = moved.groups.find((group) => group.group === 'fixed_income')!;
        expect(rfMoved.valueMinor).toBe(3_000_000);
        expect(rfMoved.items[0]).toMatchObject({ id: override.balance.id, group: 'fixed_income', valueMinor: 3_000_000 });
        expect(rfMoved.replacedItems).toEqual([
            expect.objectContaining({ id: position.id, replacedBy: 'item_balance', replacedByBalanceId: override.balance.id })
        ]);

        const rfTotal = makeRecord({ group: 'fixed_income', valueMinor: 5_000_000, isGroupTotal: true });
        const withTotal = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [position],
            balances: [override, rfTotal]
        });

        expect(withTotal.totalMinor).toBe(5_000_000);
        expect(withTotal.groups.find((group) => group.group === 'stocks')?.items).toEqual([]);
        const rfWithTotal = withTotal.groups.find((group) => group.group === 'fixed_income')!;
        expect(rfWithTotal.items.map((item) => item.id)).toEqual([rfTotal.balance.id]);
        expect(rfWithTotal.replacedItems).toEqual([
            expect.objectContaining({ id: position.id, replacedBy: 'group_total', replacedByBalanceId: rfTotal.balance.id })
        ]);
    });

    it('replaces all holdings in a group with an active group total while keeping subsequent contributions', () => {
        const itub = makeHolding({ symbol: 'ITUB4', valueMinor: 1_000_000 });
        const petr = makeHolding({ symbol: 'PETR4', name: 'Petrobras', valueMinor: 1_800_000 });
        const total = makeRecord({ group: 'stocks', valueMinor: 3_500_000, isGroupTotal: true });
        const contribution = makeRecord({ group: 'stocks', valueMinor: 200_000, source: 'contribution', isGroupTotal: false });

        const result = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [itub, petr],
            balances: [total, contribution]
        });

        const stocks = result.groups.find((group) => group.group === 'stocks')!;
        expect(result.totalMinor).toBe(3_700_000);
        expect(stocks.hasGroupTotal).toBe(true);
        expect(stocks.items.map((item) => item.id)).toEqual([total.balance.id, contribution.balance.id]);
        expect(stocks.replacedItems).toEqual([
            expect.objectContaining({ id: petr.id, replacedBy: 'group_total', replacedByBalanceId: total.balance.id }),
            expect.objectContaining({ id: itub.id, replacedBy: 'group_total', replacedByBalanceId: total.balance.id })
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
        const rfBalance = makeRecord({ group: 'fixed_income', name: 'Tesouro Selic', valueMinor: 1_120_000 });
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
        const cryptoBalance = makeRecord({ group: 'crypto', name: 'Bitcoin', valueMinor: 416_000 });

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
        const override = makeRecord(
            {
                group: 'stocks',
                valueMinor: 500_000,
                uncertain: true,
                replaces: { kind: 'position', id: missing.id }
            },
            missing.snapshot
        );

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
        expect(overridden.groups.find((group) => group.group === 'stocks')?.replacedItems).toEqual([
            {
                kind: 'position',
                id: missing.id,
                name: 'Itau Unibanco',
                symbol: 'ITUB4',
                valueMinor: null,
                valueDate: null,
                missingQuote: true,
                missingRate: false,
                replacedBy: 'item_balance',
                replacedByBalanceId: override.balance.id
            }
        ]);

        const missingUsd = makeHolding({
            group: 'international',
            symbol: 'VOO',
            name: 'Vanguard S&P 500',
            market: 'US',
            nativeCurrency: 'USD',
            nativeValueMinor: 200_000,
            valueMinor: 0,
            missingRate: true
        });
        const intlTotal = makeRecord({ group: 'international', valueMinor: 1_200_000, isGroupTotal: true });
        const withMissingRate = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [missingUsd],
            balances: [intlTotal]
        });
        expect(withMissingRate.groups.find((group) => group.group === 'international')?.replacedItems).toEqual([
            {
                kind: 'position',
                id: missingUsd.id,
                name: 'Vanguard S&P 500',
                symbol: 'VOO',
                valueMinor: null,
                valueDate: '2027-01-02',
                missingQuote: false,
                missingRate: true,
                replacedBy: 'group_total',
                replacedByBalanceId: intlTotal.balance.id
            }
        ]);

        const empty = buildUnifiedPortfolio({ asOf: '2027-01-02', usdRate: null, holdings: [], balances: [] });
        expect(empty.empty).toBe(true);
        expect(empty.totalMinor).toBe(0);
        expect(empty.groups.every((group) => group.valueMinor === 0 && group.shareBps === 0)).toBe(true);
    });

    it('ignores a replacement balance when its target is absent or its snapshot changed (buy, partial sell, holder fold or title edit)', () => {
        const originalPosition = makeHolding({ valueMinor: 2_800_000, nativeValueMinor: 2_800_000 });
        const override = makeRecord(
            {
                group: 'stocks',
                valueMinor: 3_000_000,
                uncertain: true,
                replaces: { kind: 'position', id: originalPosition.id }
            },
            originalPosition.snapshot
        );

        const afterExit = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [],
            balances: [override]
        });
        expect(afterExit.empty).toBe(true);
        expect(afterExit.totalMinor).toBe(0);
        expect(afterExit.quality.uncertainBalances).toBe(0);

        const boughtMore = makeHolding({
            id: originalPosition.id,
            assetId: originalPosition.assetId,
            quantity: '1500',
            valueMinor: 4_200_000,
            nativeValueMinor: 4_200_000,
            snapshot: { kind: 'position', quantity: '1500', averagePrice: null }
        });
        const afterBuy = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [boughtMore],
            balances: [override]
        });
        expect(afterBuy.totalMinor).toBe(4_200_000);
        expect(afterBuy.quality.uncertainBalances).toBe(0);
        expect(afterBuy.groups.find((group) => group.group === 'stocks')?.items).toEqual([
            expect.objectContaining({ kind: 'position', id: originalPosition.id, valueMinor: 4_200_000 })
        ]);
        expect(afterBuy.groups.find((group) => group.group === 'stocks')?.replacedItems).toEqual([]);

        const title = makeHolding({
            kind: 'fixed_income',
            group: 'fixed_income',
            symbol: null,
            name: 'CDB Banco',
            valueSource: 'curve',
            valueMinor: 2_100_000,
            nativeValueMinor: 2_100_000,
            snapshot: { kind: 'fixed_income', appliedMinor: 2_000_000, appliedAt: '2026-06-01', currency: 'BRL' }
        });
        const staleTitleOverride = makeRecord(
            { group: 'fixed_income', valueMinor: 1_200_000, replaces: { kind: 'fixed_income', id: title.id } },
            { kind: 'fixed_income', appliedMinor: 1_000_000, appliedAt: '2026-06-01', currency: 'BRL' }
        );
        const afterTitleEdit = buildUnifiedPortfolio({
            asOf: '2027-01-02',
            usdRate: null,
            holdings: [title],
            balances: [staleTitleOverride]
        });
        expect(afterTitleEdit.totalMinor).toBe(2_100_000);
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
        const titleOverride = makeRecord(
            {
                group: 'fixed_income',
                valueMinor: 1_200_000,
                replaces: { kind: 'fixed_income', id: maturedTitle.id }
            },
            maturedTitle.snapshot
        );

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
