import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IncomingTransaction } from '../../src/modules/transactions/domain/transactions.types';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { SpendingDataset, SpendingDatasetService } from '../../src/modules/transactions/services/spending-dataset.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { DateUtil } from '../../src/shared/utils/date.util';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedPrototypeAssets, seedUsdRate } from './support/portfolio-seed';

interface SustainBody {
    readonly state: string;
    readonly rateBps: number;
    readonly currency: string;
    readonly portfolio: { totalMinor: number; asOf: string; missingQuotes: number; hasSample: boolean } | null;
    readonly sustainable: { monthlyMinor: number } | null;
    readonly spending: {
        averageMinor: number | null;
        fixedAverageMinor: number | null;
        months: string[];
        hasSample: boolean;
        availableOn: string | null;
    } | null;
    readonly coverage: { totalBps: number; fixedBps: number | null } | null;
    readonly target: { totalMinor: number; remainingMinor: number | null } | null;
}

function floorDiv(numerator: bigint, denominator: bigint): number {
    return Number(numerator / denominator);
}

describe('self-sustain', () => {
    let harness: AllocationHarness;
    let ingestion: TransactionIngestionService;
    let accounts: FinancialAccountService;
    let dataset: SpendingDataset;
    let assetIds: Record<string, string>;

    beforeAll(async () => {
        harness = await AllocationHarness.start('self_sustain');
        ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        accounts = harness.app.get(FinancialAccountService, { strict: false });
        dataset = new SpendingDatasetService().build(DateUtil.localDateIn(DateUtil.BRAZIL_TIMEZONE));
        assetIds = await seedPrototypeAssets(harness, ['AAPL']);
        await seedUsdRate(harness);
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function spendToday(owner: Account): Promise<void> {
        const account = await harness.inCompany(owner.company.id, async () =>
            accounts.upsertProviderAccount({
                provider: 'pluggy',
                externalId: 'acc-today',
                kind: 'checking',
                name: 'Conta',
                institutionName: 'Banco',
                numberLast4: '1234',
                currency: 'BRL'
            })
        );
        const item: IncomingTransaction = {
            externalId: 'pluggy:today',
            date: DateUtil.todayInBrazil(),
            amountMinor: -50_000,
            currency: 'BRL',
            description: 'Compra',
            counterpartyName: null,
            counterpartyDocument: null,
            providerCategoryId: null
        };
        await harness.inCompany(owner.company.id, async () =>
            ingestion.ingest({ accountId: account.id, source: 'pluggy', importId: null, items: [item] })
        );
    }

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

    async function addPosition(owner: Account, symbol: string, quantity: string): Promise<void> {
        const response = await harness.call(owner.token, 'POST', '/positions', { assetId: assetIds[symbol], quantity });
        expect(response.status).toBe(201);
    }

    async function sustain(account: Account): Promise<SustainBody> {
        const response = await harness.call<SustainBody>(account.token, 'GET', '/sustain');
        expect(response.status).toBe(200);
        return response.body;
    }

    async function modules(owner: Account, change: Record<string, boolean>): Promise<void> {
        const response = await harness.call(owner.token, 'PATCH', '/account/modules', change);
        expect(response.status).toBe(200);
    }

    it('com carteira e gastos: a renda pelo total da Visão geral, a média da reserva de Objetivos e os fixos do Resumo do mês', async () => {
        const owner: Account = await harness.signUp('ready');
        const viewer: Account = await asRole(harness, owner, 'viewer');
        await loadSpending(owner);
        await addPosition(owner, 'ITUB4', '1000');
        await addPosition(owner, 'PETR4', '500');

        const body: SustainBody = await sustain(viewer);
        const overview = await harness.call<{ totalMinor: number }>(owner.token, 'GET', '/portfolio/overview');
        const reserve = await harness.call<{ averageMinor: number | null; averageMonths: string[] }>(
            owner.token,
            'GET',
            '/goals/emergency-suggestion'
        );
        const monthly = await Promise.all(
            (body.spending?.months ?? []).map(
                async (month: string) =>
                    (await harness.call<{ fixedMinor: number }>(owner.token, 'GET', `/spending/summary?month=${month}`)).body
            )
        );
        const fixedTotal: number = monthly.reduce((sum: number, item: { fixedMinor: number }): number => sum + item.fixedMinor, 0);
        const total: number = overview.body.totalMinor;
        const average: number = reserve.body.averageMinor ?? 0;
        const sustainable: number = floorDiv(BigInt(total) * 400n, 120_000n);
        const target: number = Math.ceil((average * 12 * 10_000) / 400);

        expect(body.state).toBe('ready');
        expect(body.rateBps).toBe(400);
        expect(body.portfolio).toMatchObject({ totalMinor: total, missingQuotes: 0, hasSample: false });
        expect(body.spending?.averageMinor).toBe(average);
        expect(body.spending?.months).toEqual(reserve.body.averageMonths);
        expect(body.spending?.months).toHaveLength(3);
        expect(body.spending?.fixedAverageMinor).toBe(Math.round(fixedTotal / monthly.length));
        expect(body.sustainable).toEqual({ monthlyMinor: sustainable });
        expect(body.coverage?.totalBps).toBe(floorDiv(BigInt(sustainable) * 10_000n, BigInt(average)));
        expect(body.coverage?.fixedBps).toBe(floorDiv(BigInt(sustainable) * 10_000n, BigInt(body.spending?.fixedAverageMinor ?? 1)));
        expect(body.target).toEqual({ totalMinor: target, remainingMinor: Math.max(0, target - total) });
    });

    it('ativo sem cotação não muda a renda e é contado', async () => {
        const owner: Account = await harness.signUp('missing-quote');
        await loadSpending(owner);
        await addPosition(owner, 'ITUB4', '1000');
        const before: SustainBody = await sustain(owner);

        await addPosition(owner, 'AAPL', '10');
        const after: SustainBody = await sustain(owner);

        expect(after.sustainable).toEqual(before.sustainable);
        expect([before.portfolio?.missingQuotes, after.portfolio?.missingQuotes]).toEqual([0, 1]);
    });

    it('módulo desligado não entra na conta, mesmo com dados guardados', async () => {
        const owner: Account = await harness.signUp('modules');
        await loadSpending(owner);
        await addPosition(owner, 'ITUB4', '1000');
        const both: SustainBody = await sustain(owner);

        await modules(owner, { spending: false });
        const investmentsOnly: SustainBody = await sustain(owner);
        await modules(owner, { spending: true, portfolio: false });
        const spendingOnly: SustainBody = await sustain(owner);

        expect(investmentsOnly).toMatchObject({
            state: 'needs_spending_module',
            sustainable: both.sustainable,
            spending: null,
            coverage: null,
            target: null
        });
        expect(spendingOnly).toMatchObject({
            state: 'needs_portfolio_module',
            portfolio: null,
            sustainable: null,
            spending: { averageMinor: both.spending?.averageMinor },
            coverage: null,
            target: { totalMinor: both.target?.totalMinor, remainingMinor: null }
        });
    });

    it('sem base, sem número: carteira vazia, sem transação e só o mês corrente', async () => {
        const owner: Account = await harness.signUp('no-base');
        const empty: SustainBody = await sustain(owner);
        await addPosition(owner, 'ITUB4', '1000');
        const noSpending: SustainBody = await sustain(owner);
        await spendToday(owner);
        const currentOnly: SustainBody = await sustain(owner);

        const spendingFirst: Account = await harness.signUp('no-portfolio');
        await loadSpending(spendingFirst);
        const noPortfolio: SustainBody = await sustain(spendingFirst);

        expect(empty).toMatchObject({ state: 'needs_portfolio_data', sustainable: null, coverage: null });
        expect(noSpending).toMatchObject({ state: 'needs_spending_data', coverage: null, target: null });
        expect(noSpending.sustainable?.monthlyMinor).toBeGreaterThan(0);
        expect(currentOnly).toMatchObject({ state: 'needs_closed_month', coverage: null, target: null });
        expect(currentOnly.spending?.availableOn).toMatch(/^\d{4}-\d{2}-01$/);
        expect(noPortfolio).toMatchObject({ state: 'needs_portfolio_data', coverage: null, portfolio: { totalMinor: 0 } });
        expect(noPortfolio.target?.remainingMinor).toBe(noPortfolio.target?.totalMinor);
    });

    it('carteira em outra moeda base: unsupported_currency, sem nenhum valor', async () => {
        const owner: Account = await harness.signUp('usd');
        await loadSpending(owner);
        await addPosition(owner, 'ITUB4', '1000');
        const settings = await harness.call(owner.token, 'PUT', '/allocation/settings', { baseCurrency: 'USD' });

        const body: SustainBody = await sustain(owner);

        expect(settings.status).toBe(200);
        expect(body).toEqual({
            state: 'unsupported_currency',
            rateBps: 400,
            currency: 'BRL',
            portfolio: null,
            sustainable: null,
            spending: null,
            coverage: null,
            target: null,
            projection: expect.objectContaining({ state: 'unavailable', year: null, contribution: null })
        });
    });

    it('exige sessão e não vaza entre contas', async () => {
        const owner: Account = await harness.signUp('scoped');
        const stranger: Account = await harness.signUp('scoped-stranger');
        await loadSpending(owner);
        await addPosition(owner, 'ITUB4', '1000');

        const anonymous = await harness.call(null, 'GET', '/sustain');
        const foreign: SustainBody = await sustain(stranger);

        expect(anonymous.status).toBe(401);
        expect(foreign.state).toBe('needs_portfolio_data');
        expect(foreign.spending?.averageMinor).toBeNull();
    });
});
