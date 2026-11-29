import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OperationInput, OperationKind } from '../../src/modules/positions/domain/investment-operations.types';
import { PositionOperationsService } from '../../src/modules/positions/services/position-operations.service';
import { TaxReportClockPort } from '../../src/modules/tax-report/ports/tax-report-clock.port';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness, ApiResponse } from './support/allocation-harness';

interface DatedBody {
    readonly date: string;
    readonly quantity: string;
    readonly costMinor: number | null;
}

interface AssetBody {
    readonly assetId: string;
    readonly symbol: string;
    readonly kind: string;
    readonly previous: DatedBody | null;
    readonly current: DatedBody | null;
    readonly today: { readonly quantity: string; readonly costMinor: number | null } | null;
    readonly status: string;
    readonly reason: string | null;
    readonly operationsCount: number;
    readonly firstTradeDate: string | null;
    readonly lastTradeDate: string | null;
    readonly group: string | null;
    readonly code: string | null;
    readonly issuerCnpj: string | null;
    readonly description: string | null;
}

interface FromStatementBody {
    readonly label: string;
    readonly institution: string | null;
    readonly reason: string;
}

interface IncomeBody {
    readonly source: string;
    readonly groups: {
        readonly sheet: string;
        readonly code: string | null;
        readonly reason: string | null;
        readonly label: string;
        readonly payers: {
            readonly assetId: string;
            readonly symbol: string;
            readonly name: string;
            readonly issuerCnpj: string | null;
            readonly amountMinor: number;
            readonly withholdingLikely: boolean;
        }[];
    }[];
}

interface SaleMonthBody {
    readonly month: string;
    readonly stocksSoldMinor: number;
    readonly otherSoldMinor: number;
    readonly review: boolean;
    readonly unknownAmount: boolean;
}

interface ReportBody {
    readonly year: number;
    readonly partial: boolean;
    readonly minYear: number;
    readonly maxYear: number;
    readonly codesFrom: { readonly exercise: number; readonly checkedOn: string; readonly declarationExercise: number };
    readonly holders: {
        readonly holderUserId: string | null;
        readonly assets: AssetBody[];
        readonly fromStatements: FromStatementBody[];
        readonly income: IncomeBody;
        readonly saleMonths: SaleMonthBody[];
    }[];
}

interface ProblemBody {
    readonly type: string;
    readonly meta?: Record<string, unknown>;
}

const NOW: Date = new Date('2026-11-28T15:00:00Z');
const CODES_2025: ReportBody['codesFrom'] = { exercise: 2026, checkedOn: '2026-11-28', declarationExercise: 2026 };
const CODES_2026: ReportBody['codesFrom'] = { exercise: 2026, checkedOn: '2026-11-28', declarationExercise: 2027 };
const PETROBRAS_CNPJ: string = '33000167000101';
const NO_INCOME: IncomeBody = { source: 'none', groups: [] };

describe('GET /tax-report', () => {
    let harness: AllocationHarness;
    let operations: PositionOperationsService;
    let clock: TaxReportClockPort;
    const assetIds: Record<string, string> = {};

    beforeAll(async () => {
        harness = await AllocationHarness.start('tax_report');
        operations = harness.app.get(PositionOperationsService, { strict: false });
        clock = harness.app.get(TaxReportClockPort, { strict: false });
        const catalog: [string, string, string, string, string][] = [
            ['PETR4', 'B3', 'stock', 'acoes_br', 'BRL'],
            ['HGLG11', 'B3', 'fii', 'fii', 'BRL'],
            ['BOVA11', 'B3', 'etf', 'acoes_br', 'BRL'],
            ['AAPL', 'US', 'stock', 'acoes_eua', 'USD'],
            ['IPCA2035', 'TESOURO', 'treasury', 'rf_ipca', 'BRL'],
            ['BTC', 'CRYPTO', 'crypto', 'cripto', 'BRL']
        ];
        for (const [symbol, market, kind, group, currency] of catalog) {
            const id: string = crypto.randomUUID();
            await harness.pg.query(
                `INSERT INTO "Assets" ("id","market","externalId","symbol","name","kind","typeGroup","suggestedClassKey","currency","quotesProvider","quantityDecimals")
                 VALUES ($1,$2,$3,$3,$3,$4,$5,$5,$6,'brapi',0)`,
                [id, market, symbol, kind, group, currency]
            );
            assetIds[symbol] = id;
        }
        await harness.pg.query(
            `INSERT INTO "AssetIssuerLinks" ("id","assetId","issuerKind","cnpj","source") VALUES (gen_random_uuid(), $1, 'company', $2, 'cvm_fca')`,
            [assetIds['PETR4'], PETROBRAS_CNPJ]
        );
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    afterAll(async () => {
        await harness.stop();
    });

    function operation(
        symbol: string,
        kind: OperationKind,
        quantity: string,
        unitPrice: string,
        tradeDate: string,
        lineNumber: number
    ): OperationInput {
        return {
            assetId: assetIds[symbol] ?? '',
            kind,
            incomeKind: null,
            tradeDate,
            settlementDate: null,
            lineNumber,
            quantity,
            unitPrice,
            grossMinor: 0,
            feesMinor: 0,
            withheldTaxMinor: null,
            currency: 'BRL',
            fxRate: null,
            grossBrlMinor: null,
            dayTrade: false,
            historyOnly: false,
            direction: null,
            sourceRef: `${symbol}:${kind}:${tradeDate}:${String(lineNumber)}`
        };
    }

    async function importAll(account: Account, holderUserId: string | null, items: OperationInput[]): Promise<string> {
        return harness.inCompany(account.company.id, async () => {
            const created = await operations.createImport({
                createdBy: account.user.id,
                source: 'b3',
                fileSha256: crypto.randomUUID(),
                fileName: 'movimentacao.xlsx',
                noteNumbers: []
            });
            await operations.apply(created.id, holderUserId, items);
            return created.id;
        });
    }

    async function addPosition(account: Account, symbol: string, quantity: string, averagePrice: string): Promise<void> {
        const response = await harness.call(account.token, 'POST', '/positions', { assetId: assetIds[symbol], quantity, averagePrice });
        expect(response.status).toBe(201);
    }

    async function report(account: Account, query: string): Promise<ApiResponse<ReportBody>> {
        return harness.call<ReportBody>(account.token, 'GET', `/tax-report?${query}`);
    }

    function assetOf(body: ReportBody, symbol: string, holderUserId: string | null = null): AssetBody | undefined {
        return body.holders.find((holder) => holder.holderUserId === holderUserId)?.assets.find((asset) => asset.symbol === symbol);
    }

    function fixClock(at: Date): void {
        vi.spyOn(clock, 'now').mockReturnValue(at);
    }

    it('reports the position at both 31/12 by average cost, verified against the current position', async () => {
        fixClock(NOW);
        const account: Account = await harness.signUp('card');
        await importAll(account, null, [
            operation('PETR4', 'buy', '100', '30', '2024-03-10', 1),
            operation('PETR4', 'buy', '100', '40', '2025-02-10', 1),
            operation('PETR4', 'sell', '50', '45', '2025-08-05', 1),
            operation('AAPL', 'buy', '1', '100', '2025-02-10', 2)
        ]);

        const response: ApiResponse<ReportBody> = await report(account, 'year=2025');

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            year: 2025,
            partial: false,
            minYear: 2024,
            maxYear: 2026,
            codesFrom: CODES_2025,
            holders: [
                {
                    holderUserId: null,
                    assets: [
                        {
                            assetId: assetIds['PETR4'],
                            symbol: 'PETR4',
                            name: 'PETR4',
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
                            issuerCnpj: PETROBRAS_CNPJ,
                            description: '150 ações de PETR4, CNPJ 33.000.167/0001-01, custo médio de R$ 35,00 por unidade.'
                        }
                    ],
                    fromStatements: [{ label: 'AAPL', institution: null, reason: 'foreign' }],
                    income: NO_INCOME,
                    saleMonths: [{ month: '2025-08', stocksSoldMinor: 225000, otherSoldMinor: 0, review: false, unknownAmount: false }]
                }
            ]
        });
    });

    it('marks the current year as partial, ending today', async () => {
        fixClock(new Date('2025-09-15T15:00:00Z'));
        const account: Account = await harness.signUp('partial');
        await importAll(account, null, [operation('PETR4', 'buy', '10', '20', '2025-02-10', 1)]);

        const response: ApiResponse<ReportBody> = await report(account, 'year=2025');

        expect([response.body.partial, assetOf(response.body, 'PETR4')?.current]).toEqual([
            true,
            { date: '2025-09-15', quantity: '10', costMinor: 20000 }
        ]);
    });

    it('reports a hand-made position as no_history, and as verified once its history comes as history only', async () => {
        fixClock(NOW);
        const account: Account = await harness.signUp('manual');
        await addPosition(account, 'PETR4', '100', '30');

        const before: ApiResponse<ReportBody> = await report(account, 'year=2026');
        expect(assetOf(before.body, 'PETR4')).toMatchObject({
            previous: null,
            current: null,
            today: { quantity: '100', costMinor: 300000 },
            status: 'no_history'
        });

        await importAll(account, null, [{ ...operation('PETR4', 'buy', '100', '30', '2024-03-10', 1), historyOnly: true }]);
        const after: ApiResponse<ReportBody> = await report(account, 'year=2025');

        expect(assetOf(after.body, 'PETR4')).toMatchObject({
            previous: { quantity: '100', costMinor: 300000 },
            current: { quantity: '100', costMinor: 300000 },
            status: 'verified'
        });
    });

    it('marks incomplete history when the operations do not rebuild the current position', async () => {
        fixClock(NOW);
        const account: Account = await harness.signUp('mismatch');
        await addPosition(account, 'PETR4', '10', '20');
        await importAll(account, null, [operation('PETR4', 'buy', '10', '30', '2025-03-10', 1)]);

        const response: ApiResponse<ReportBody> = await report(account, 'year=2025');

        expect(assetOf(response.body, 'PETR4')).toMatchObject({
            previous: { quantity: '0', costMinor: 0 },
            current: { quantity: '10', costMinor: 30000 },
            today: { quantity: '20', costMinor: 50000 },
            status: 'incomplete_history',
            reason: 'position_mismatch'
        });
    });

    it('reads every operation of an account with more than 5,000', async () => {
        fixClock(NOW);
        const account: Account = await harness.signUp('many');
        const importId: string = await importAll(account, null, []);
        await harness.pg.query(
            `INSERT INTO "InvestmentOperations" ("id","companyId","importId","assetId","kind","tradeDate","lineNumber","quantity","unitPrice","grossMinor","currency","fingerprint")
             SELECT gen_random_uuid(), $1, $2, $3, 'buy', '2025-01-02'::date + (n % 300), n, 1, 1, 100, 'BRL', 'bulk-' || n
             FROM generate_series(1, 5001) AS n`,
            [account.company.id, importId, assetIds['HGLG11']]
        );
        await addPosition(account, 'HGLG11', '5001', '1');

        const response: ApiResponse<ReportBody> = await report(account, 'year=2025');

        expect(assetOf(response.body, 'HGLG11')).toMatchObject({
            current: { quantity: '5001', costMinor: 500100 },
            status: 'verified',
            operationsCount: 5001
        });
    });

    it('filters by holder: a person never sees what belongs to another', async () => {
        fixClock(NOW);
        const owner: Account = await harness.signUp('holders');
        const ana: Account = await asRole(harness, owner, 'editor');
        await importAll(owner, owner.user.id, [operation('PETR4', 'buy', '10', '20', '2025-01-02', 1)]);
        await importAll(owner, ana.user.id, [operation('HGLG11', 'buy', '3', '100', '2025-01-02', 1)]);
        await importAll(owner, null, [operation('PETR4', 'buy', '7', '10', '2025-01-02', 1)]);

        const everyone: ApiResponse<ReportBody> = await report(owner, 'year=2025');
        const mine: ApiResponse<ReportBody> = await report(owner, `year=2025&holder=${owner.user.id}`);
        const whole: ApiResponse<ReportBody> = await report(owner, 'year=2025&holder=all');

        expect(everyone.body.holders.map((holder) => holder.holderUserId).sort()).toEqual([null, ana.user.id, owner.user.id].sort());
        expect(mine.body.holders).toEqual([
            {
                holderUserId: owner.user.id,
                assets: [expect.objectContaining({ symbol: 'PETR4', status: 'verified' })],
                fromStatements: [],
                income: NO_INCOME,
                saleMonths: []
            }
        ]);
        expect(whole.body.holders).toEqual([
            {
                holderUserId: null,
                assets: [expect.objectContaining({ symbol: 'PETR4', current: expect.objectContaining({ quantity: '7' }) })],
                fromStatements: [],
                income: NO_INCOME,
                saleMonths: []
            }
        ]);
    });

    it('accepts only the current year without operations, and refuses years outside the range', async () => {
        fixClock(NOW);
        const empty: Account = await harness.signUp('empty');
        const withHistory: Account = await harness.signUp('range');
        await importAll(withHistory, null, [operation('PETR4', 'buy', '10', '20', '2024-03-10', 1)]);

        const current: ApiResponse<ReportBody> = await report(empty, 'year=2026');
        const past: ApiResponse<ProblemBody> = await harness.call<ProblemBody>(empty.token, 'GET', '/tax-report?year=2025');
        const before: ApiResponse<ProblemBody> = await harness.call<ProblemBody>(withHistory.token, 'GET', '/tax-report?year=2023');
        const future: ApiResponse<ProblemBody> = await harness.call<ProblemBody>(withHistory.token, 'GET', '/tax-report?year=2027');
        const missing: ApiResponse<ProblemBody> = await harness.call<ProblemBody>(withHistory.token, 'GET', '/tax-report');

        expect(current).toEqual({
            status: 200,
            body: { year: 2026, partial: true, minYear: 2026, maxYear: 2026, codesFrom: CODES_2026, holders: [] }
        });
        expect([past.status, past.body.type, past.body.meta]).toEqual([
            400,
            'tax_report.year_out_of_range',
            { year: 2025, minYear: 2026, maxYear: 2026 }
        ]);
        expect([before.status, before.body.type]).toEqual([400, 'tax_report.year_out_of_range']);
        expect([future.status, future.body.type]).toEqual([400, 'tax_report.year_out_of_range']);
        expect(missing.status).toBe(400);
        expect((await report(withHistory, 'year=2024')).status).toBe(200);
    });

    it('never includes example data', async () => {
        fixClock(NOW);
        const account: Account = await harness.signUp('sample');
        await harness.pg.query(
            `INSERT INTO "Positions" ("id","companyId","assetId","quantity","averagePrice","isSample") VALUES (gen_random_uuid(), $1, $2, 10, 20, true)`,
            [account.company.id, assetIds['PETR4']]
        );

        expect((await report(account, 'year=2026')).body.holders).toEqual([]);
    });

    async function addTitle(account: Account, overrides: Record<string, unknown>): Promise<void> {
        const response = await harness.call(account.token, 'POST', '/fixed-income/titles', {
            kind: 'cdb',
            name: 'CDB Daycoval 2027',
            indexer: 'prefixed',
            rateBps: 1200,
            appliedMinor: 1_000_000,
            appliedAt: '2025-03-10',
            maturityDate: '2027-03-10',
            ...overrides
        });
        expect(response.status).toBe(201);
    }

    it('gives each asset its code, CNPJ and description, and lists what to fetch from the statements', async () => {
        fixClock(NOW);
        const owner: Account = await harness.signUp('declaration');
        const ana: Account = await asRole(harness, owner, 'editor');
        await importAll(owner, null, [
            operation('HGLG11', 'buy', '90', '100', '2025-01-02', 1),
            operation('BOVA11', 'buy', '10', '120', '2025-01-02', 2),
            operation('PETR4', 'buy', '10', '20', '2024-01-02', 3),
            operation('PETR4', 'sell', '10', '25', '2025-03-02', 4)
        ]);
        await importAll(owner, ana.user.id, [operation('BTC', 'buy', '1', '100', '2025-01-02', 1)]);
        await addPosition(owner, 'IPCA2035', '2', '3000');
        await addTitle(owner, { issuerId: 'banco-daycoval' });
        await addTitle(owner, { name: 'CDB sem emissor', holderUserId: ana.user.id });
        await harness.pg.query(
            `INSERT INTO "FixedIncomeTitles" ("id","companyId","kind","name","indexer","rateBps","appliedMinor","appliedAt","maturityDate","taxRegime","isSample")
             VALUES (gen_random_uuid(), $1, 'cdb', 'CDB de exemplo', 'prefixed', 1000, 100000, '2025-01-02', '2027-01-02', 'regressive', true)`,
            [owner.company.id]
        );

        const response: ApiResponse<ReportBody> = await report(owner, 'year=2025');

        expect(response.body.codesFrom).toEqual(CODES_2025);
        expect(
            response.body.holders[0]?.assets.map((asset) => [asset.symbol, asset.group, asset.code, asset.issuerCnpj, asset.description])
        ).toEqual([
            ['BOVA11', '07', '06', '10406511000161', '10 cotas de BOVA11, CNPJ 10.406.511/0001-61, custo médio de R$ 120,00 por unidade.'],
            ['HGLG11', '07', '03', null, '90 cotas de HGLG11, custo médio de R$ 100,00 por unidade.'],
            ['PETR4', '03', '01', PETROBRAS_CNPJ, 'Posição encerrada em 2025.']
        ]);
        expect(response.body.holders.map((holder) => [holder.holderUserId, holder.fromStatements])).toEqual([
            [
                null,
                [
                    { label: 'CDB Daycoval 2027', institution: 'Banco Daycoval', reason: 'fixed_income' },
                    { label: 'IPCA2035', institution: null, reason: 'treasury' }
                ]
            ],
            [
                ana.user.id,
                [
                    { label: 'BTC', institution: null, reason: 'crypto' },
                    { label: 'CDB sem emissor', institution: null, reason: 'fixed_income' }
                ]
            ]
        ]);
        expect((await report(owner, `year=2025&holder=${ana.user.id}`)).body.holders).toEqual([
            {
                holderUserId: ana.user.id,
                assets: [],
                fromStatements: [
                    { label: 'BTC', institution: null, reason: 'crypto' },
                    { label: 'CDB sem emissor', institution: null, reason: 'fixed_income' }
                ],
                income: NO_INCOME,
                saleMonths: []
            }
        ]);
    });

    function credited(
        symbol: string,
        incomeKind: OperationInput['incomeKind'],
        grossMinor: number,
        date: string,
        line: number
    ): OperationInput {
        return { ...operation(symbol, 'income', '100', '0', date, line), incomeKind, grossMinor, unitPrice: null };
    }

    it('sums the income credited in the year by payer and sheet, per holder', async () => {
        fixClock(NOW);
        const owner: Account = await harness.signUp('income');
        const bruno: Account = await asRole(harness, owner, 'editor');
        await importAll(owner, null, [
            operation('PETR4', 'buy', '100', '30', '2024-03-10', 1),
            operation('HGLG11', 'buy', '10', '100', '2024-03-10', 2),
            operation('BOVA11', 'buy', '10', '100', '2024-03-10', 3),
            credited('PETR4', 'dividend', 15000, '2025-05-20', 4),
            credited('PETR4', 'jcp', 8500, '2025-08-20', 5),
            credited('HGLG11', 'fii_income', 20000, '2025-03-14', 6),
            credited('BOVA11', 'fii_income', 700, '2025-04-14', 7),
            credited('PETR4', 'dividend', 9900, '2024-11-20', 8)
        ]);
        await importAll(owner, bruno.user.id, [operation('PETR4', 'buy', '100', '25', '2024-03-10', 1)]);

        const everyone: ApiResponse<ReportBody> = await report(owner, 'year=2025');
        const onlyBruno: ApiResponse<ReportBody> = await report(owner, `year=2025&holder=${bruno.user.id}`);

        const whole: IncomeBody | undefined = everyone.body.holders.find((holder) => holder.holderUserId === null)?.income;
        expect(whole?.source).toBe('statement');
        expect(whole?.groups.map((group) => [group.sheet, group.code, group.reason, group.label, group.payers])).toEqual([
            [
                'exempt',
                '09',
                null,
                'Lucros e dividendos',
                [
                    {
                        assetId: assetIds['PETR4'],
                        symbol: 'PETR4',
                        name: 'PETR4',
                        issuerCnpj: PETROBRAS_CNPJ,
                        amountMinor: 15000,
                        withholdingLikely: false
                    }
                ]
            ],
            [
                'exclusive',
                '10',
                null,
                'Juros sobre capital próprio, como creditado na B3',
                [expect.objectContaining({ symbol: 'PETR4', amountMinor: 8500 })]
            ],
            [
                'exempt',
                '99',
                null,
                'Rendimentos de FII',
                [expect.objectContaining({ symbol: 'HGLG11', issuerCnpj: null, amountMinor: 20000 })]
            ],
            [
                'review',
                null,
                'etf_income',
                'Provento de ETF não tem ficha definida aqui. Confira com o informe.',
                [expect.objectContaining({ symbol: 'BOVA11', issuerCnpj: '10406511000161', amountMinor: 700 })]
            ]
        ]);
        expect(onlyBruno.body.holders).toEqual([
            expect.objectContaining({
                holderUserId: bruno.user.id,
                assets: [expect.objectContaining({ symbol: 'PETR4' })],
                income: NO_INCOME
            })
        ]);
        expect(everyone.body.holders.find((holder) => holder.holderUserId === bruno.user.id)?.income).toEqual(NO_INCOME);
    });

    function sold(symbol: string, grossMinor: number, date: string, line: number): OperationInput {
        return { ...operation(symbol, 'sell', '100', '0', date, line), grossMinor };
    }

    it('lists the months with a sale per holder and marks the ones to check, without any gain or tax', async () => {
        fixClock(NOW);
        const owner: Account = await harness.signUp('sales');
        const carla: Account = await asRole(harness, owner, 'editor');
        await importAll(owner, null, [
            operation('PETR4', 'buy', '1000', '30', '2024-03-10', 1),
            operation('HGLG11', 'buy', '100', '100', '2024-03-10', 2),
            operation('BTC', 'buy', '100', '100', '2024-03-10', 3),
            operation('AAPL', 'buy', '100', '100', '2024-03-10', 4),
            sold('PETR4', 2200000, '2025-03-12', 5),
            sold('PETR4', 225000, '2025-08-05', 6),
            sold('HGLG11', 105000, '2025-09-20', 7),
            sold('PETR4', 2000000, '2025-10-01', 8),
            sold('PETR4', 0, '2025-11-03', 9),
            sold('BTC', 9000000, '2025-04-10', 10),
            sold('AAPL', 9000000, '2025-04-10', 11),
            sold('PETR4', 9000000, '2024-12-30', 12)
        ]);
        await importAll(owner, carla.user.id, [
            operation('PETR4', 'buy', '1000', '30', '2024-03-10', 1),
            sold('PETR4', 1500000, '2025-03-20', 2)
        ]);

        const everyone: ApiResponse<ReportBody> = await report(owner, 'year=2025');

        expect(everyone.status).toBe(200);
        expect(everyone.body.holders.map((holder) => [holder.holderUserId, holder.saleMonths])).toEqual([
            [
                null,
                [
                    { month: '2025-03', stocksSoldMinor: 2200000, otherSoldMinor: 0, review: true, unknownAmount: false },
                    { month: '2025-08', stocksSoldMinor: 225000, otherSoldMinor: 0, review: false, unknownAmount: false },
                    { month: '2025-09', stocksSoldMinor: 0, otherSoldMinor: 105000, review: true, unknownAmount: false },
                    { month: '2025-10', stocksSoldMinor: 2000000, otherSoldMinor: 0, review: false, unknownAmount: false },
                    { month: '2025-11', stocksSoldMinor: 0, otherSoldMinor: 0, review: true, unknownAmount: true }
                ]
            ],
            [carla.user.id, [{ month: '2025-03', stocksSoldMinor: 1500000, otherSoldMinor: 0, review: false, unknownAmount: false }]]
        ]);
        expect(Object.keys(everyone.body.holders[0]?.saleMonths[0] ?? {}).sort()).toEqual([
            'month',
            'otherSoldMinor',
            'review',
            'stocksSoldMinor',
            'unknownAmount'
        ]);
        expect((await report(owner, `year=2025&holder=${carla.user.id}`)).body.holders.map((holder) => holder.saleMonths)).toEqual([
            [{ month: '2025-03', stocksSoldMinor: 1500000, otherSoldMinor: 0, review: false, unknownAmount: false }]
        ]);
    });

    it('asks for a session', async () => {
        expect((await harness.call(null, 'GET', '/tax-report?year=2026')).status).toBe(401);
    });
});
