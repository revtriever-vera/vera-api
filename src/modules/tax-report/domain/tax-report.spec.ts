import { describe, expect, it } from 'vitest';
import { LedgerOperation } from '../../positions/services/investment-operations-reader.service';
import { PositionHistoryService } from '../../positions/services/position-history.service';
import { codesTableFor } from './declaration-codes';
import { HeldPosition, holdersOf, ReportInput } from './tax-report';
import { windowOf } from './report-window';
import { HeldElsewhere, PayerAsset, ReportedAsset, TaxReportAsset, TaxReportHolder } from './tax-report.types';

const history: PositionHistoryService = new PositionHistoryService();
const PETR4: ReportedAsset = {
    id: 'asset-petr4',
    symbol: 'PETR4',
    name: 'Petrobras PN',
    kind: 'stock',
    currency: 'BRL',
    issuerCnpj: '33000167000101',
    etfClass: null
};
const HGLG11: ReportedAsset = {
    id: 'asset-hglg11',
    symbol: 'HGLG11',
    name: 'CSHG Logistica',
    kind: 'fii',
    currency: 'BRL',
    issuerCnpj: null,
    etfClass: null
};
const ASSETS: ReadonlyMap<string, ReportedAsset> = new Map([
    [PETR4.id, PETR4],
    [HGLG11.id, HGLG11]
]);
const PERSON: string = 'person-a';
const PAYERS: ReadonlyMap<string, PayerAsset> = new Map(
    [...ASSETS.values()].map((asset: ReportedAsset): [string, PayerAsset] => [
        asset.id,
        { id: asset.id, symbol: asset.symbol, name: asset.name, kind: asset.kind, issuerCnpj: asset.issuerCnpj }
    ])
);

let line: number = 0;

function op(
    kind: LedgerOperation['kind'],
    quantity: string,
    unitPrice: string | null,
    tradeDate: string,
    extra: Partial<LedgerOperation> = {}
): LedgerOperation {
    line += 1;
    return {
        id: `op-${String(line)}`,
        assetId: PETR4.id,
        holderUserId: null,
        kind,
        incomeKind: null,
        tradeDate,
        settlementDate: null,
        lineNumber: line,
        quantity,
        unitPrice,
        grossMinor: 0,
        feesMinor: 0,
        withheldTaxMinor: null,
        currency: 'BRL',
        grossBrlMinor: null,
        appliedToPosition: true,
        ...extra
    };
}

function position(quantity: string, averagePrice: string | null, extra: Partial<HeldPosition> = {}): HeldPosition {
    return { assetId: PETR4.id, holderUserId: null, quantity, averagePrice, ...extra };
}

function report(
    operations: LedgerOperation[],
    positions: HeldPosition[],
    year: number = 2025,
    today: string = '2026-11-28',
    elsewhere: HeldElsewhere[] = []
): TaxReportHolder[] {
    const input: ReportInput = {
        window: windowOf(year, today),
        assets: ASSETS,
        operations,
        positions,
        codes: codesTableFor(year),
        elsewhere,
        payers: PAYERS
    };
    return holdersOf(history, input);
}

function only(holders: TaxReportHolder[]): TaxReportAsset {
    const asset: TaxReportAsset | undefined = holders[0]?.assets[0];
    if (holders.length !== 1 || holders[0]?.assets.length !== 1 || asset === undefined) {
        throw new Error('expected one asset');
    }
    return asset;
}

const CARD_HISTORY: LedgerOperation[] = [
    op('buy', '100', '30', '2024-03-10'),
    op('buy', '100', '40', '2025-02-10'),
    op('sell', '50', '45', '2025-08-05')
];

describe('holdersOf', () => {
    it('reports the card example by average cost at both dates, verified', () => {
        expect(only(report(CARD_HISTORY, [position('150.0000000000', '35.00000000')]))).toEqual({
            assetId: PETR4.id,
            symbol: 'PETR4',
            name: 'Petrobras PN',
            kind: 'stock',
            previous: { date: '2024-12-31', quantity: '100', costMinor: 300000 },
            current: { date: '2025-12-31', quantity: '150', costMinor: 525000 },
            today: { quantity: '150', costMinor: 525000 },
            status: 'verified',
            reason: null,
            operationsCount: 3,
            firstTradeDate: '2024-03-10',
            lastTradeDate: '2025-08-05',
            group: '03',
            code: '01',
            issuerCnpj: '33000167000101',
            description: '150 ações de Petrobras PN (PETR4), CNPJ 33.000.167/0001-01, custo médio de R$ 35,00 por unidade.'
        });
    });

    it('describes a FII without a known CNPJ, and a position closed in the year', () => {
        const fii: TaxReportAsset = only(
            report([op('buy', '5', '100', '2025-01-02', { assetId: HGLG11.id })], [position('5', '100', { assetId: HGLG11.id })])
        );
        const closed: TaxReportAsset = only(report([op('buy', '10', '20', '2024-01-02'), op('sell', '10', '25', '2025-03-02')], []));

        expect([fii.group, fii.code, fii.issuerCnpj, fii.description]).toEqual([
            '07',
            '03',
            null,
            '5 cotas de CSHG Logistica (HGLG11), custo médio de R$ 100,00 por unidade.'
        ]);
        expect(closed.description).toBe('Posição encerrada em 2025.');
    });

    it('leaves out of a year an asset first bought in the next year, though held today (revtriever-vera/vera#526)', () => {
        const holders: TaxReportHolder[] = report([op('buy', '30', '55', '2025-04-07')], [position('30', '55')], 2024);

        expect(holders.flatMap((holder: TaxReportHolder) => holder.assets)).toEqual([]);
    });

    it('leaves out of a year an asset sold whole in an earlier year (revtriever-vera/vera#526)', () => {
        const holders: TaxReportHolder[] = report([op('buy', '10', '20', '2023-05-02'), op('sell', '10', '25', '2024-03-02')], [], 2025);

        expect(holders.flatMap((holder: TaxReportHolder) => holder.assets)).toEqual([]);
    });

    it('keeps an asset bought and sold inside the year, without calling it a position closed in the year', () => {
        const roundTrip: TaxReportAsset = only(report([op('buy', '10', '20', '2025-02-03'), op('sell', '10', '25', '2025-06-02')], []));

        expect([roundTrip.previous?.quantity, roundTrip.current?.quantity, roundTrip.description]).toEqual(['0', '0', null]);
    });

    it('lists what to fetch from the statements under its holder, even a holder without B3 assets', () => {
        const elsewhere: HeldElsewhere[] = [
            { holderUserId: PERSON, label: 'CDB Banco X', institution: 'Banco X', reason: 'fixed_income' },
            { holderUserId: null, label: 'Bitcoin', institution: null, reason: 'crypto' },
            { holderUserId: null, label: 'Apple', institution: null, reason: 'foreign' }
        ];

        const holders: TaxReportHolder[] = report(
            [op('buy', '7', '10', '2025-01-02')],
            [position('7', '10')],
            2025,
            '2026-11-28',
            elsewhere
        );

        expect(holders.map((holder: TaxReportHolder) => [holder.holderUserId, holder.assets.length, holder.fromStatements])).toEqual([
            [
                null,
                1,
                [
                    { label: 'Bitcoin', institution: null, reason: 'crypto' },
                    { label: 'Apple', institution: null, reason: 'foreign' }
                ]
            ],
            [PERSON, 0, [{ label: 'CDB Banco X', institution: 'Banco X', reason: 'fixed_income' }]]
        ]);
    });

    it('counts only the operations up to the current date', () => {
        expect(only(report(CARD_HISTORY, [position('150', '35')], 2024))).toMatchObject({
            previous: { date: '2023-12-31', quantity: '0', costMinor: 0 },
            current: { date: '2024-12-31', quantity: '100', costMinor: 300000 },
            status: 'verified',
            operationsCount: 1,
            lastTradeDate: '2024-03-10'
        });
    });

    it('shows zero at both dates for an asset bought and sold inside the year', () => {
        const operations: LedgerOperation[] = [op('buy', '10', '20', '2025-03-01'), op('sell', '10', '25', '2025-06-01')];

        expect(only(report(operations, []))).toMatchObject({
            previous: { quantity: '0', costMinor: 0 },
            current: { quantity: '0', costMinor: 0 },
            today: null,
            status: 'verified'
        });
    });

    it('zeroes the current date of an asset sold out in the year', () => {
        const operations: LedgerOperation[] = [op('buy', '10', '20', '2024-03-01'), op('sell', '10', '25', '2025-06-01')];

        expect(only(report(operations, []))).toMatchObject({
            previous: { quantity: '10', costMinor: 20000 },
            current: { quantity: '0', costMinor: 0 },
            today: null,
            status: 'verified'
        });
    });

    it('leaves out an asset with no quantity and no trade in the year', () => {
        const operations: LedgerOperation[] = [op('buy', '10', '20', '2023-03-01'), op('sell', '10', '25', '2023-06-01')];

        expect(report(operations, [])).toEqual([]);
    });

    it('reports a hand-made position without operations as no_history', () => {
        expect(only(report([], [position('80', '12.345')]))).toMatchObject({
            previous: null,
            current: null,
            today: { quantity: '80', costMinor: 98760 },
            status: 'no_history',
            reason: null,
            operationsCount: 0,
            firstTradeDate: null,
            lastTradeDate: null
        });
    });

    it('marks incomplete history with the rebuilt values when the quantity differs from today', () => {
        expect(only(report(CARD_HISTORY, [position('160', '35')]))).toMatchObject({
            previous: { quantity: '100', costMinor: 300000 },
            current: { quantity: '150', costMinor: 525000 },
            today: { quantity: '160', costMinor: 560000 },
            status: 'incomplete_history',
            reason: 'position_mismatch'
        });
    });

    it('marks incomplete history when the average price differs at the second decimal', () => {
        expect(only(report(CARD_HISTORY, [position('150', '35.01')]))).toMatchObject({
            status: 'incomplete_history',
            reason: 'position_mismatch'
        });
        expect(only(report(CARD_HISTORY, [position('150', '35.004')]))).toMatchObject({ status: 'verified' });
    });

    it('marks incomplete history when the operations rebuild a position that no longer exists', () => {
        expect(only(report(CARD_HISTORY, []))).toMatchObject({ today: null, status: 'incomplete_history', reason: 'position_mismatch' });
    });

    it('nulls both dates when a sell is larger than the balance', () => {
        const operations: LedgerOperation[] = [op('buy', '10', '20', '2024-03-01'), op('sell', '20', '25', '2025-06-01')];

        expect(only(report(operations, [position('10', '20')]))).toMatchObject({
            previous: null,
            current: null,
            today: { quantity: '10', costMinor: 20000 },
            status: 'incomplete_history',
            reason: 'sell_exceeds_position',
            operationsCount: 2
        });
    });

    it('never turns an unknown cost into zero', () => {
        const operations: LedgerOperation[] = [op('buy', '10', '20', '2024-03-01'), op('buy', '10', null, '2025-06-01')];

        expect(only(report(operations, [position('20', '20')]))).toMatchObject({
            previous: { quantity: '10', costMinor: 20000 },
            current: { quantity: '20', costMinor: null },
            today: { quantity: '20', costMinor: 40000 },
            status: 'incomplete_history',
            reason: 'unknown_cost'
        });
        expect(only(report([op('buy', '10', null, '2025-06-01')], [position('10', null)]))).toMatchObject({
            current: { quantity: '10', costMinor: null },
            today: { quantity: '10', costMinor: null },
            reason: 'unknown_cost'
        });
    });

    it('verifies a hand-made position whose history came later as history only', () => {
        const operations: LedgerOperation[] = [op('buy', '100', '30', '2024-03-10', { appliedToPosition: false })];

        expect(only(report(operations, [position('100', '30')]))).toMatchObject({
            status: 'verified',
            current: { quantity: '100', costMinor: 300000 }
        });
    });

    it('applies the stored split factor and bonus at their dates', () => {
        const operations: LedgerOperation[] = [
            op('buy', '100', '30', '2024-03-10'),
            op('split', '2', null, '2025-04-01'),
            op('bonus', '20', '5', '2025-05-01')
        ];

        expect(only(report(operations, [position('220', '14.09090909')]))).toMatchObject({
            previous: { quantity: '100', costMinor: 300000 },
            current: { quantity: '220', costMinor: 310000 },
            status: 'verified'
        });
    });

    it('marks the bonus cost to check, without inventing it, when the bonus line brings no price', () => {
        const operations: LedgerOperation[] = [op('buy', '100', '30', '2024-03-10'), op('bonus', '20', null, '2025-05-01')];

        expect(only(report(operations, [position('120', '25')]))).toMatchObject({
            previous: { quantity: '100', costMinor: 300000 },
            current: { quantity: '120', costMinor: null },
            status: 'incomplete_history',
            reason: 'bonus_cost'
        });
    });

    it('keeps an unknown buy cost as unknown_cost even with a bonus without price', () => {
        const operations: LedgerOperation[] = [op('buy', '100', null, '2024-03-10'), op('bonus', '20', null, '2025-05-01')];

        expect(only(report(operations, [position('120', null)]))).toMatchObject({ status: 'incomplete_history', reason: 'unknown_cost' });
    });

    it('ignores income operations in the position and its counters', () => {
        const operations: LedgerOperation[] = [...CARD_HISTORY, op('income', '0', '1.5', '2025-09-01', { incomeKind: 'dividend' })];

        expect(only(report(operations, [position('150', '35')]))).toMatchObject({ status: 'verified', operationsCount: 3 });
    });

    it('uses today as the current date of the current year', () => {
        expect(only(report(CARD_HISTORY, [position('150', '35')], 2025, '2025-09-15'))).toMatchObject({
            current: { date: '2025-09-15', quantity: '150', costMinor: 525000 }
        });
    });

    it('rebuilds each holder apart, the whole account first, assets by symbol', () => {
        const operations: LedgerOperation[] = [
            op('buy', '10', '20', '2025-01-02', { holderUserId: PERSON }),
            op('buy', '5', '100', '2025-01-02', { assetId: HGLG11.id }),
            op('buy', '7', '10', '2025-01-02')
        ];
        const positions: HeldPosition[] = [
            position('10', '20', { holderUserId: PERSON }),
            position('5', '100', { assetId: HGLG11.id }),
            position('7', '10')
        ];

        const holders: TaxReportHolder[] = report(operations, positions);

        expect(
            holders.map((holder: TaxReportHolder) => [
                holder.holderUserId,
                holder.assets.map((asset: TaxReportAsset) => [asset.symbol, asset.current?.quantity])
            ])
        ).toEqual([
            [
                null,
                [
                    ['HGLG11', '5'],
                    ['PETR4', '7']
                ]
            ],
            [PERSON, [['PETR4', '10']]]
        ]);
        expect(
            holders.flatMap((holder: TaxReportHolder) => holder.assets).every((asset: TaxReportAsset) => asset.status === 'verified')
        ).toBe(true);
    });

    it('leaves out assets outside the reported catalog', () => {
        expect(
            report([op('buy', '1', '10', '2025-01-02', { assetId: 'asset-btc' })], [position('1', '10', { assetId: 'asset-btc' })])
        ).toEqual([]);
    });

    it('gives each holder only its own income, and a holder with income only gets an entry', () => {
        const income = (holderUserId: string | null, grossMinor: number): LedgerOperation =>
            op('income', '100', null, '2025-05-20', { holderUserId, incomeKind: 'dividend', grossMinor, appliedToPosition: false });
        const holders: TaxReportHolder[] = report(
            [op('buy', '100', '30', '2024-03-10'), income(null, 15000), income(PERSON, 4000)],
            [position('100', '30')]
        );

        expect(
            holders.map((holder: TaxReportHolder) => [
                holder.holderUserId,
                holder.assets.length,
                holder.income.source,
                holder.income.groups.map((group) => group.payers.map((payer) => payer.amountMinor))
            ])
        ).toEqual([
            [null, 1, 'statement', [[15000]]],
            [PERSON, 0, 'statement', [[4000]]]
        ]);
    });

    it('answers income none, with no group, for a holder with B3 assets and no income in the year', () => {
        const holders: TaxReportHolder[] = report(
            [op('buy', '100', '30', '2024-03-10'), op('income', '100', null, '2024-05-20', { incomeKind: 'dividend', grossMinor: 9000 })],
            [position('100', '30')]
        );

        expect(holders.map((holder: TaxReportHolder) => holder.income)).toEqual([{ source: 'none', groups: [] }]);
    });

    it('gives each holder the months of its own sales, and none to a holder without sales', () => {
        const holders: TaxReportHolder[] = report(
            [
                ...CARD_HISTORY,
                op('buy', '10', '100', '2024-03-10', { assetId: HGLG11.id, holderUserId: PERSON }),
                op('sell', '10', '105', '2025-09-20', { assetId: HGLG11.id, holderUserId: PERSON })
            ],
            [position('150', '35'), position('0', null, { assetId: HGLG11.id, holderUserId: PERSON })]
        );

        expect(holders.map((holder: TaxReportHolder) => [holder.holderUserId, holder.saleMonths])).toEqual([
            [null, [{ month: '2025-08', stocksSoldMinor: 225000, otherSoldMinor: 0, review: false, unknownAmount: false }]],
            [PERSON, [{ month: '2025-09', stocksSoldMinor: 0, otherSoldMinor: 105000, review: true, unknownAmount: false }]]
        ]);
        expect(report(CARD_HISTORY, [position('150', '35')], 2024).map((holder: TaxReportHolder) => holder.saleMonths)).toEqual([[]]);
    });
});
