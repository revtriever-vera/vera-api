import { describe, expect, it } from 'vitest';
import { LedgerOperation } from '../../positions/services/investment-operations-reader.service';
import { windowOf } from './report-window';
import { saleAmountOf, saleMonthsByHolder, STOCK_SALES_EXEMPTION_LIMIT_MINOR } from './sale-months';
import { ReportedAsset, ReportedAssetKind, SaleMonth } from './tax-report.types';

function asset(id: string, kind: ReportedAssetKind): ReportedAsset {
    return { id, symbol: id.toUpperCase(), name: id, kind, currency: 'BRL', issuerCnpj: null, etfClass: null };
}

const ASSETS: ReadonlyMap<string, ReportedAsset> = new Map(
    [asset('petr4', 'stock'), asset('hglg11', 'fii'), asset('bova11', 'etf'), asset('aapl34', 'bdr')].map(
        (item: ReportedAsset): [string, ReportedAsset] => [item.id, item]
    )
);
const PERSON_A: string = 'person-a';
const PERSON_B: string = 'person-b';

let line: number = 0;

function sale(assetId: string, grossMinor: number, tradeDate: string, extra: Partial<LedgerOperation> = {}): LedgerOperation {
    line += 1;
    return {
        id: `op-${String(line)}`,
        assetId,
        holderUserId: null,
        kind: 'sell',
        incomeKind: null,
        tradeDate,
        settlementDate: null,
        lineNumber: line,
        quantity: '100',
        unitPrice: '10',
        grossMinor,
        feesMinor: 0,
        withheldTaxMinor: null,
        currency: 'BRL',
        grossBrlMinor: null,
        appliedToPosition: true,
        ...extra
    };
}

function monthsOf(operations: LedgerOperation[], holder: string | null = null, year: number = 2025): SaleMonth[] | undefined {
    return saleMonthsByHolder({ window: windowOf(year, '2026-11-28'), operations, assets: ASSETS }).get(holder);
}

describe('saleMonthsByHolder', () => {
    it('marks the months of the card: stocks above R$ 20.000,00, and any FII sale', () => {
        expect(
            monthsOf([sale('petr4', 2_200_000, '2025-03-12'), sale('petr4', 225_000, '2025-08-05'), sale('hglg11', 105_000, '2025-09-20')])
        ).toEqual([
            { month: '2025-03', stocksSoldMinor: 2_200_000, otherSoldMinor: 0, review: true, unknownAmount: false },
            { month: '2025-08', stocksSoldMinor: 225_000, otherSoldMinor: 0, review: false, unknownAmount: false },
            { month: '2025-09', stocksSoldMinor: 0, otherSoldMinor: 105_000, review: true, unknownAmount: false }
        ]);
    });

    it('does not mark exactly R$ 20.000,00 in stocks, summed over the month', () => {
        expect(STOCK_SALES_EXEMPTION_LIMIT_MINOR).toBe(2_000_000);
        expect(monthsOf([sale('petr4', 1_500_000, '2025-04-02'), sale('petr4', 500_000, '2025-04-30')])).toEqual([
            { month: '2025-04', stocksSoldMinor: 2_000_000, otherSoldMinor: 0, review: false, unknownAmount: false }
        ]);
        expect(monthsOf([sale('petr4', 2_000_001, '2025-04-02')])?.[0]?.review).toBe(true);
    });

    it('puts FII, ETF and BDR in otherSoldMinor and keeps them apart from stocks', () => {
        expect(
            monthsOf([
                sale('petr4', 300_000, '2025-05-02'),
                sale('hglg11', 1_000, '2025-05-03'),
                sale('bova11', 2_000, '2025-05-04'),
                sale('aapl34', 4_000, '2025-05-05')
            ])
        ).toEqual([{ month: '2025-05', stocksSoldMinor: 300_000, otherSoldMinor: 7_000, review: true, unknownAmount: false }]);
    });

    it('uses the month of the trade date and only the year asked, ignoring buys, income and assets outside the report', () => {
        expect(
            monthsOf([
                sale('petr4', 2_500_000, '2024-12-30', { settlementDate: '2025-01-02' }),
                sale('petr4', 100_000, '2025-01-31', { settlementDate: '2025-02-03' }),
                sale('petr4', 9_000_000, '2025-02-10', { kind: 'buy' }),
                sale('petr4', 9_000_000, '2025-02-10', { kind: 'income' }),
                sale('btc', 9_000_000, '2025-02-10')
            ])
        ).toEqual([{ month: '2025-01', stocksSoldMinor: 100_000, otherSoldMinor: 0, review: false, unknownAmount: false }]);
    });

    it('never adds the sales of one holder to another', () => {
        const operations: LedgerOperation[] = [
            sale('petr4', 1_500_000, '2025-03-10', { holderUserId: PERSON_A }),
            sale('petr4', 1_500_000, '2025-03-11', { holderUserId: PERSON_B })
        ];
        expect(monthsOf(operations, PERSON_A)).toEqual([
            { month: '2025-03', stocksSoldMinor: 1_500_000, otherSoldMinor: 0, review: false, unknownAmount: false }
        ]);
        expect(monthsOf(operations, PERSON_B)?.[0]?.stocksSoldMinor).toBe(1_500_000);
        expect(monthsOf(operations, null)).toBeUndefined();
    });

    it('never counts a sale without value as zero: the month is marked for review', () => {
        expect(monthsOf([sale('petr4', 1_000_000, '2025-06-02'), sale('petr4', 0, '2025-06-20', { unitPrice: null })])).toEqual([
            { month: '2025-06', stocksSoldMinor: 1_000_000, otherSoldMinor: 0, review: true, unknownAmount: true }
        ]);
    });

    it('reports no field of gain, loss, tax or rate', () => {
        const month: SaleMonth | undefined = monthsOf([sale('petr4', 2_200_000, '2025-03-12')])?.[0];
        expect(Object.keys(month ?? {}).sort()).toEqual(['month', 'otherSoldMinor', 'review', 'stocksSoldMinor', 'unknownAmount']);
    });
});

describe('saleAmountOf', () => {
    it('takes the gross value, then quantity x price, and is null without both', () => {
        expect(saleAmountOf({ grossMinor: 225_000, quantity: '50', unitPrice: '44' })).toBe(225_000);
        expect(saleAmountOf({ grossMinor: 0, quantity: '50', unitPrice: '45.005' })).toBe(225_025);
        expect(saleAmountOf({ grossMinor: 0, quantity: '50', unitPrice: null })).toBeNull();
    });
});
