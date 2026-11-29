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
}

interface ReportBody {
    readonly year: number;
    readonly partial: boolean;
    readonly holders: { readonly holderUserId: string | null; readonly assets: AssetBody[] }[];
}

interface ProblemBody {
    readonly type: string;
    readonly meta?: Record<string, unknown>;
}

const NOW: Date = new Date('2026-11-28T15:00:00Z');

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
            ['AAPL', 'US', 'stock', 'acoes_eua', 'USD']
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
                            lastTradeDate: '2025-08-05'
                        }
                    ]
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
            { holderUserId: owner.user.id, assets: [expect.objectContaining({ symbol: 'PETR4', status: 'verified' })] }
        ]);
        expect(whole.body.holders).toEqual([
            {
                holderUserId: null,
                assets: [expect.objectContaining({ symbol: 'PETR4', current: expect.objectContaining({ quantity: '7' }) })]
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

        expect(current).toEqual({ status: 200, body: { year: 2026, partial: true, holders: [] } });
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

    it('asks for a session', async () => {
        expect((await harness.call(null, 'GET', '/tax-report?year=2026')).status).toBe(401);
    });
});
