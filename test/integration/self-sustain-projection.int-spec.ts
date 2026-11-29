import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projectToTarget } from '../../src/modules/self-sustain/domain/sustain-projection';
import { IncomingTransaction } from '../../src/modules/transactions/domain/transactions.types';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { SpendingDataset, SpendingDatasetService } from '../../src/modules/transactions/services/spending-dataset.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { DateUtil } from '../../src/shared/utils/date.util';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedPrototypeAssets } from './support/portfolio-seed';

interface Projection {
    readonly state: string;
    readonly year: number | null;
    readonly months: number | null;
    readonly annualRateBps: number;
    readonly horizonYears: number;
    readonly startMonth: string;
    readonly contribution: { monthlyMinor: number; source: string; months: number | null } | null;
    readonly detected: { monthlyMinor: number; source: string; months: number | null; excludedCount: number } | null;
    readonly informedMonthlyMinor: number | null;
}

interface SustainBody {
    readonly state: string;
    readonly portfolio: { totalMinor: number } | null;
    readonly target: { totalMinor: number } | null;
    readonly projection: Projection;
}

interface Operation {
    readonly kind: string;
    readonly tradeDate: string;
    readonly grossMinor: number;
}

function monthsAgo(today: string, months: number): string {
    const date: Date = new Date(`${today.slice(0, 7)}-10T12:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() - months);
    return date.toISOString().slice(0, 10);
}

describe('self-sustain: projeção', () => {
    let harness: AllocationHarness;
    let ingestion: TransactionIngestionService;
    let accounts: FinancialAccountService;
    let dataset: SpendingDataset;
    let assetIds: Record<string, string>;
    const today: string = DateUtil.todayInBrazil();

    beforeAll(async () => {
        harness = await AllocationHarness.start('self_sustain_projection');
        ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        accounts = harness.app.get(FinancialAccountService, { strict: false });
        dataset = new SpendingDatasetService().build(DateUtil.localDateIn(DateUtil.BRAZIL_TIMEZONE));
        assetIds = await seedPrototypeAssets(harness);
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function loadSpending(owner: Account): Promise<void> {
        for (const spec of dataset.accounts) {
            const created = await harness.inCompany(owner.company.id, async () =>
                accounts.upsertProviderAccount({
                    provider: 'pluggy',
                    externalId: `acc-${spec.key}`,
                    kind: spec.kind,
                    name: spec.name,
                    institutionName: spec.institutionName,
                    numberLast4: spec.numberLast4,
                    currency: spec.currency
                })
            );
            const items: IncomingTransaction[] = dataset.transactions
                .filter((transaction) => transaction.accountKey === spec.key)
                .map((transaction) => ({
                    externalId: `pluggy:${transaction.key}`,
                    date: transaction.date,
                    amountMinor: transaction.amountMinor,
                    currency: 'BRL',
                    description: transaction.description,
                    counterpartyName: transaction.counterpartyName,
                    counterpartyDocument: transaction.counterpartyDocument,
                    providerCategoryId: transaction.providerCategoryId
                }));
            await harness.inCompany(owner.company.id, async () =>
                ingestion.ingest({ accountId: created.id, source: 'pluggy', importId: null, items })
            );
        }
    }

    async function ready(name: string): Promise<Account> {
        const owner: Account = await harness.signUp(name);
        await loadSpending(owner);
        const response = await harness.call(owner.token, 'POST', '/positions', { assetId: assetIds['ITUB4'], quantity: '1000' });
        expect(response.status).toBe(201);
        return owner;
    }

    async function operations(account: Account, items: readonly Operation[]): Promise<void> {
        const importId: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "InvestmentImports" ("id","companyId","source","fileSha256","fileName") VALUES ($1,$2,'model',$3,'ops.csv')`,
            [importId, account.company.id, importId]
        );
        for (const [index, item] of items.entries()) {
            await harness.pg.query(
                `INSERT INTO "InvestmentOperations" ("id","companyId","importId","assetId","kind","tradeDate","quantity","unitPrice","grossMinor","currency","appliedToPosition","fingerprint") VALUES ($1,$2,$3,$4,$5,$6,1,1,$7,'BRL',$8,$9)`,
                [
                    crypto.randomUUID(),
                    account.company.id,
                    importId,
                    assetIds['PETR4'],
                    item.kind,
                    item.tradeDate,
                    item.grossMinor,
                    item.kind !== 'income',
                    `${importId}-${String(index)}`
                ]
            );
        }
    }

    async function sustain(account: Account, query: string = ''): Promise<SustainBody> {
        const response = await harness.call<SustainBody>(account.token, 'GET', `/sustain${query}`);
        expect(response.status).toBe(200);
        return response.body;
    }

    function expectedYear(body: SustainBody, contributionMinor: number): number | null {
        return projectToTarget({
            startMonth: today.slice(0, 7),
            netWorthMinor: body.portfolio?.totalMinor ?? 0,
            targetMinor: body.target?.totalMinor ?? 0,
            contributionMinor,
            rateBps: 400
        }).year;
    }

    it('sem histórico de operações: o aporte vem das saídas para Investimentos nos gastos', async () => {
        const owner: Account = await ready('transfers');

        const body: SustainBody = await sustain(owner);

        expect(body.state).toBe('ready');
        expect(body.projection).toMatchObject({
            annualRateBps: 400,
            horizonYears: 50,
            startMonth: today.slice(0, 7),
            contribution: { monthlyMinor: 200_000, source: 'spending_transfers', months: 3 },
            detected: { monthlyMinor: 200_000, source: 'spending_transfers', months: 3, excludedCount: 0 },
            informedMonthlyMinor: null
        });
        expect(body.projection.year).toBe(expectedYear(body, 200_000));
        expect(body.projection.state).toBe(body.projection.year === null ? 'beyond_horizon' : 'ready');
    });

    it('com histórico importado: compras menos vendas menos proventos dos 12 meses fechados, ÷ 12', async () => {
        const owner: Account = await ready('operations');
        await operations(owner, [
            { kind: 'buy', tradeDate: monthsAgo(today, 36), grossMinor: 5_000_000 },
            { kind: 'buy', tradeDate: monthsAgo(today, 13), grossMinor: 7_000_000 },
            { kind: 'buy', tradeDate: monthsAgo(today, 6), grossMinor: 1_200_000 },
            { kind: 'buy', tradeDate: monthsAgo(today, 2), grossMinor: 900_000 },
            { kind: 'sell', tradeDate: monthsAgo(today, 1), grossMinor: 300_000 },
            { kind: 'income', tradeDate: monthsAgo(today, 1), grossMinor: 60_000 },
            { kind: 'buy', tradeDate: monthsAgo(today, 0), grossMinor: 4_000_000 }
        ]);

        const body: SustainBody = await sustain(owner);

        expect(body.projection.contribution).toEqual({ monthlyMinor: 145_000, source: 'operations', months: 12 });
        expect(body.projection.year).toBe(expectedYear(body, 145_000));
    });

    it('simular um valor não grava; guardar troca a origem; limpar volta ao detectado', async () => {
        const owner: Account = await ready('informed');
        const editor: Account = await asRole(harness, owner, 'editor');
        const viewer: Account = await asRole(harness, owner, 'viewer');

        const simulated: SustainBody = await sustain(viewer, '?contributionMinor=1000000');
        expect(simulated.projection.contribution).toEqual({ monthlyMinor: 1_000_000, source: 'simulated', months: null });
        expect(simulated.projection.year).toBe(expectedYear(simulated, 1_000_000));
        expect((await sustain(owner)).projection.informedMonthlyMinor).toBeNull();

        const forbidden = await harness.call(viewer.token, 'PATCH', '/sustain/settings', { monthlyContributionMinor: 1 });
        expect(forbidden.status).toBe(403);

        const saved = await harness.call(editor.token, 'PATCH', '/sustain/settings', { monthlyContributionMinor: 0 });
        expect(saved).toMatchObject({ status: 200, body: { monthlyContributionMinor: 0 } });
        const informed: SustainBody = await sustain(viewer);
        expect(informed.projection).toMatchObject({
            informedMonthlyMinor: 0,
            contribution: { monthlyMinor: 0, source: 'informed' },
            detected: { source: 'spending_transfers' }
        });
        expect(informed.projection.year).toBe(expectedYear(informed, 0));

        const cleared = await harness.call(owner.token, 'PATCH', '/sustain/settings', { monthlyContributionMinor: null });
        expect(cleared).toMatchObject({ status: 200, body: { monthlyContributionMinor: null } });
        expect((await sustain(owner)).projection.contribution?.source).toBe('spending_transfers');
    });

    it('valor fora da faixa é 422; valor que não é inteiro é 400', async () => {
        const owner: Account = await harness.signUp('invalid');

        const negative = await harness.call<{ type: string }>(owner.token, 'PATCH', '/sustain/settings', { monthlyContributionMinor: -1 });
        const tooLarge = await harness.call<{ type: string }>(owner.token, 'PATCH', '/sustain/settings', {
            monthlyContributionMinor: 100_000_001
        });
        const fraction = await harness.call(owner.token, 'PATCH', '/sustain/settings', { monthlyContributionMinor: 1.5 });
        const top = await harness.call(owner.token, 'PATCH', '/sustain/settings', { monthlyContributionMinor: 100_000_000 });
        const query = await harness.call<{ type: string }>(owner.token, 'GET', '/sustain?contributionMinor=-1');
        const text = await harness.call(owner.token, 'GET', '/sustain?contributionMinor=abc');

        expect([negative.status, negative.body.type]).toEqual([422, 'sustain.invalid_contribution']);
        expect([tooLarge.status, tooLarge.body.type]).toEqual([422, 'sustain.invalid_contribution']);
        expect(fraction.status).toBe(400);
        expect(top.status).toBe(200);
        expect([query.status, query.body.type]).toEqual([422, 'sustain.invalid_contribution']);
        expect(text.status).toBe(400);
    });

    it('sem base para o número: unavailable, sem aporte calculado', async () => {
        const owner: Account = await harness.signUp('unavailable');
        await harness.call(owner.token, 'PATCH', '/sustain/settings', { monthlyContributionMinor: 50_000 });

        const body: SustainBody = await sustain(owner);

        expect(body.projection).toMatchObject({
            state: 'unavailable',
            year: null,
            months: null,
            contribution: null,
            detected: null,
            informedMonthlyMinor: 50_000
        });
    });

    it('a exportação da conta traz o aporte informado', async () => {
        const owner: Account = await harness.signUp('export');
        await harness.call(owner.token, 'PATCH', '/sustain/settings', { monthlyContributionMinor: 123_400 });

        const exported = await harness.call<{ sections: { allocation: { settings: { monthlyContributionMinor: number | null } } } }>(
            owner.token,
            'GET',
            '/account/export'
        );

        expect(exported.status).toBe(200);
        expect(exported.body.sections.allocation.settings.monthlyContributionMinor).toBe(123_400);
    });
});
