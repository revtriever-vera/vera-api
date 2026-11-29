import { describe, expect, it } from 'vitest';
import { LedgerOperation } from '../../positions/services/investment-operations-reader.service';
import { DECLARATION_CODES } from './declaration-codes';
import { DIVIDEND_WITHHOLDING_THRESHOLD_MINOR, incomeByHolder, incomeLineOf } from './income-report';
import { windowOf } from './report-window';
import { HolderIncome, IncomeCodes, IncomeGroup, IncomeLine, PayerAsset } from './tax-report.types';

const CODES: IncomeCodes = DECLARATION_CODES[0].income;

function payer(id: string, symbol: string, kind: PayerAsset['kind'], issuerCnpj: string | null = null): PayerAsset {
    return { id, symbol, name: `${symbol} SA`, kind, issuerCnpj };
}

const PETR4: PayerAsset = payer('asset-petr4', 'PETR4', 'stock', '33000167000101');
const MXRF11: PayerAsset = payer('asset-mxrf11', 'MXRF11', 'fii', '97521225000125');
const AAPL34: PayerAsset = payer('asset-aapl34', 'AAPL34', 'bdr');
const BTC: PayerAsset = payer('asset-btc', 'BTC', null);
const PAYERS: ReadonlyMap<string, PayerAsset> = new Map(
    [PETR4, MXRF11, AAPL34, BTC].map((asset: PayerAsset): [string, PayerAsset] => [asset.id, asset])
);
const PERSON: string = 'person-a';

let line: number = 0;

function income(
    asset: PayerAsset,
    incomeKind: LedgerOperation['incomeKind'],
    grossMinor: number,
    tradeDate: string,
    extra: Partial<LedgerOperation> = {}
): LedgerOperation {
    line += 1;
    return {
        id: `op-${String(line)}`,
        assetId: asset.id,
        holderUserId: null,
        kind: 'income',
        incomeKind,
        tradeDate,
        settlementDate: null,
        lineNumber: line,
        quantity: '100',
        unitPrice: null,
        grossMinor,
        feesMinor: 0,
        withheldTaxMinor: null,
        currency: 'BRL',
        grossBrlMinor: null,
        appliedToPosition: false,
        ...extra
    };
}

function incomeOf(operations: LedgerOperation[], year: number = 2025, holder: string | null = null): HolderIncome | undefined {
    return incomeByHolder({ window: windowOf(year, '2026-11-28'), operations, payers: PAYERS, codes: CODES }).get(holder);
}

function summary(result: HolderIncome | undefined): [string, string | null, string[]][] {
    return (result?.groups ?? []).map((group: IncomeGroup): [string, string | null, string[]] => [
        group.sheet,
        group.code,
        group.payers.map((item) => `${item.symbol}:${String(item.amountMinor)}`)
    ]);
}

describe('incomeLineOf', () => {
    it('puts stock dividends in exempt 09, stock JCP in exclusive 10 and FII income in exempt 99', () => {
        expect(
            [incomeLineOf('stock', 'dividend', CODES), incomeLineOf('stock', 'jcp', CODES), incomeLineOf('fii', 'fii_income', CODES)].map(
                (item: IncomeLine) => [item.sheet, item.code, item.reason]
            )
        ).toEqual([
            ['exempt', '09', null],
            ['exclusive', '10', null],
            ['exempt', '99', null]
        ]);
        expect(incomeLineOf('stock', 'jcp', CODES).label).toBe('Juros sobre capital próprio, como creditado na B3');
    });

    it('sends every other case to review, without code, with the reason', () => {
        const lines: IncomeLine[] = [
            incomeLineOf('bdr', 'dividend', CODES),
            incomeLineOf('etf', 'fii_income', CODES),
            incomeLineOf('stock', 'fii_income', CODES),
            incomeLineOf('fii', 'dividend', CODES),
            incomeLineOf(null, 'staking', CODES),
            incomeLineOf('stock', 'interest', CODES),
            incomeLineOf(null, 'dividend', CODES),
            incomeLineOf('stock', null, CODES)
        ];

        expect(lines.map((item: IncomeLine) => [item.sheet, item.code, item.reason])).toEqual([
            ['review', null, 'bdr_income'],
            ['review', null, 'etf_income'],
            ['review', null, 'stock_other_income'],
            ['review', null, 'fii_other_income'],
            ['review', null, 'interest_or_staking'],
            ['review', null, 'interest_or_staking'],
            ['review', null, 'outside_b3'],
            ['review', null, 'stock_other_income']
        ]);
        expect(lines[0]?.label).toBe('Rendimento de BDR não é isento. Confira com o informe.');
    });
});

describe('incomeByHolder', () => {
    it('sums what was credited in the year by payer, split by sheet, in the card order', () => {
        const result: HolderIncome | undefined = incomeOf([
            income(MXRF11, 'fii_income', 20000, '2025-03-14'),
            income(PETR4, 'jcp', 8500, '2025-08-20'),
            income(PETR4, 'dividend', 10000, '2025-05-20'),
            income(PETR4, 'dividend', 5000, '2025-11-20'),
            income(AAPL34, 'dividend', 300, '2025-06-01'),
            income(PETR4, 'dividend', 7000, '2024-12-30')
        ]);

        expect(result?.source).toBe('statement');
        expect(summary(result)).toEqual([
            ['exempt', '09', ['PETR4:15000']],
            ['exclusive', '10', ['PETR4:8500']],
            ['exempt', '99', ['MXRF11:20000']],
            ['review', null, ['AAPL34:300']]
        ]);
        expect(result?.groups[0]?.payers[0]).toEqual({
            assetId: PETR4.id,
            symbol: 'PETR4',
            name: 'PETR4 SA',
            issuerCnpj: '33000167000101',
            amountMinor: 15000,
            withholdingLikely: false
        });
    });

    it('takes the credit date over the trade date, and leaves out what credits in another year', () => {
        const result: HolderIncome | undefined = incomeOf([
            income(PETR4, 'dividend', 1000, '2024-12-20', { settlementDate: '2025-01-10' }),
            income(PETR4, 'dividend', 2000, '2025-12-20', { settlementDate: '2026-01-10' })
        ]);

        expect(summary(result)).toEqual([['exempt', '09', ['PETR4:1000']]]);
    });

    it('takes the BRL amount of an income in another currency, and leaves out one without it', () => {
        const result: HolderIncome | undefined = incomeOf([
            income(BTC, 'staking', 10, '2025-02-01', { currency: 'USD', grossBrlMinor: 550 }),
            income(BTC, 'staking', 10, '2025-02-02', { currency: 'USD', grossBrlMinor: null })
        ]);

        expect(summary(result)).toEqual([['review', null, ['BTC:550']]]);
    });

    it('keeps holders apart and ignores operations that are not income or have no known payer', () => {
        const operations: LedgerOperation[] = [
            income(PETR4, 'dividend', 15000, '2025-05-20'),
            income(PETR4, 'dividend', 4000, '2025-05-20', { holderUserId: PERSON }),
            income(PETR4, null, 999, '2025-05-20', { kind: 'buy' }),
            income(payer('unknown', 'XXXX3', 'stock'), 'dividend', 999, '2025-05-20')
        ];

        expect(summary(incomeOf(operations))).toEqual([['exempt', '09', ['PETR4:15000']]]);
        expect(summary(incomeOf(operations, 2025, PERSON))).toEqual([['exempt', '09', ['PETR4:4000']]]);
        expect(incomeOf(operations, 2024)).toBeUndefined();
    });

    it('flags a payer whose dividends pass R$ 50.000,00 in one month to one holder, from 2026 on', () => {
        const over: LedgerOperation[] = [
            income(PETR4, 'dividend', DIVIDEND_WITHHOLDING_THRESHOLD_MINOR, '2026-04-10'),
            income(PETR4, 'dividend', 1, '2026-04-25'),
            income(PETR4, 'jcp', DIVIDEND_WITHHOLDING_THRESHOLD_MINOR + 1, '2026-04-25')
        ];
        const exactly: LedgerOperation[] = [
            income(PETR4, 'dividend', DIVIDEND_WITHHOLDING_THRESHOLD_MINOR, '2026-04-10'),
            income(PETR4, 'dividend', DIVIDEND_WITHHOLDING_THRESHOLD_MINOR, '2026-05-10')
        ];
        const before: LedgerOperation[] = [income(PETR4, 'dividend', DIVIDEND_WITHHOLDING_THRESHOLD_MINOR + 1, '2025-04-10')];

        const flags = (operations: LedgerOperation[], year: number): boolean[] =>
            (incomeOf(operations, year)?.groups ?? []).flatMap((group: IncomeGroup) => group.payers.map((item) => item.withholdingLikely));

        expect(flags(over, 2026)).toEqual([true, false]);
        expect(flags(exactly, 2026)).toEqual([false]);
        expect(flags(before, 2025)).toEqual([false]);
    });
});
