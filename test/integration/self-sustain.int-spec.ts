import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MonthlyReviewService } from '../../src/modules/portfolio-watch/services/monthly-review.service';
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
    readonly income: IncomeBody | null;
}

interface IncomeBody {
    readonly state: string;
    readonly months: number;
    readonly fromMonth: string | null;
    readonly toMonth: string | null;
    readonly totalMinor: number | null;
    readonly monthlyAverageMinor: number | null;
    readonly fixedCoverageBps: number | null;
    readonly groceriesAverageMinor: number | null;
    readonly groceriesMonths: number | null;
    readonly excludedCount: number;
    readonly sources: { operations: number; ledger: number };
}

interface IncomeOperation {
    readonly kind: string;
    readonly tradeDate: string;
    readonly grossMinor: number;
    readonly withheldTaxMinor?: number | null;
    readonly currency?: string;
    readonly grossBrlMinor?: number | null;
}

const CURRENT_MONTH: string = DateUtil.todayInBrazil().slice(0, 7);

function monthsAgo(count: number): string {
    const index: number = Number(CURRENT_MONTH.slice(0, 4)) * 12 + Number(CURRENT_MONTH.slice(5, 7)) - 1 - count;
    return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, '0')}`;
}

function dayOf(monthsBack: number, day: number = 15): string {
    return `${monthsAgo(monthsBack)}-${String(day).padStart(2, '0')}`;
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

    async function importOperations(owner: Account, items: readonly IncomeOperation[]): Promise<string> {
        const importId: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "InvestmentImports" ("id","companyId","source","fileSha256","fileName") VALUES ($1,$2,'model',$3,'ops.csv')`,
            [importId, owner.company.id, importId]
        );
        for (const [index, item] of items.entries()) {
            await harness.pg.query(
                `INSERT INTO "InvestmentOperations" ("id","companyId","importId","assetId","kind","tradeDate","quantity","unitPrice","grossMinor","withheldTaxMinor","currency","grossBrlMinor","appliedToPosition","fingerprint") VALUES ($1,$2,$3,$4,$5,$6,100,1,$7,$8,$9,$10,false,$11)`,
                [
                    crypto.randomUUID(),
                    owner.company.id,
                    importId,
                    assetIds['ITUB4'],
                    item.kind,
                    item.tradeDate,
                    item.grossMinor,
                    item.withheldTaxMinor ?? null,
                    item.currency ?? 'BRL',
                    item.grossBrlMinor ?? null,
                    `${importId}-${String(index)}`
                ]
            );
        }
        return importId;
    }

    async function recordLedger(owner: Account, paymentDate: string, amountMinor: number): Promise<void> {
        await harness.pg.query(
            `INSERT INTO "PortfolioIncomeLedger" ("id","companyId","eventId","assetId","quantityAtExDate","amountMinor","currency","paymentDate") VALUES ($1,$2,$3,$4,'100',$5,'BRL',$6)`,
            [crypto.randomUUID(), owner.company.id, crypto.randomUUID(), assetIds['ITUB4'], amountMinor, paymentDate]
        );
    }

    async function monthlyReviewIncome(owner: Account, month: string): Promise<{ amountMinor: number; source: string }> {
        await harness.pg.query(
            `INSERT INTO "PortfolioMonthlySnapshots" ("id","companyId","month","assetId","holdingKind","classId","quantity","price","valueMinor","currency") VALUES ($1,$2,$3,$4,'position',NULL,'100','30',300000,'BRL')`,
            [crypto.randomUUID(), owner.company.id, CURRENT_MONTH, assetIds['ITUB4']]
        );
        const reviews: MonthlyReviewService = harness.app.get(MonthlyReviewService, { strict: false });
        const review = await harness.inCompany(owner.company.id, async () => reviews.build(owner.company.id, month));
        return review?.income ?? { amountMinor: -1, source: 'none' };
    }

    it('proventos: importado nos meses que têm, estimado nos outros, e o mês bate com o Raio-X', async () => {
        const owner: Account = await harness.signUp('income-mixed');
        await loadSpending(owner);
        await addPosition(owner, 'ITUB4', '1000');
        await importOperations(owner, [
            { kind: 'buy', tradeDate: dayOf(14), grossMinor: 1_000_000 },
            { kind: 'income', tradeDate: dayOf(1), grossMinor: 50_000, withheldTaxMinor: 7_500 },
            { kind: 'income', tradeDate: dayOf(3), grossMinor: 20_000 },
            { kind: 'income', tradeDate: dayOf(13), grossMinor: 99_999 },
            { kind: 'income', tradeDate: dayOf(0), grossMinor: 99_999 }
        ]);
        await recordLedger(owner, dayOf(1, 20), 88_888);
        await recordLedger(owner, dayOf(2, 20), 30_000);
        await recordLedger(owner, dayOf(5, 20), 12_500);

        const body: SustainBody = await sustain(owner);
        const raioX = await monthlyReviewIncome(owner, monthsAgo(1));
        const income: IncomeBody | null = body.income;

        expect(raioX).toEqual({ amountMinor: 42_500, source: 'operations' });
        expect(income).toMatchObject({
            state: 'ready',
            months: 12,
            fromMonth: monthsAgo(12),
            toMonth: monthsAgo(1),
            totalMinor: 42_500 + 30_000 + 20_000 + 12_500,
            monthlyAverageMinor: Math.floor(105_000 / 12),
            excludedCount: 0,
            sources: { operations: 2, ledger: 2 }
        });
        expect(income?.groceriesAverageMinor).toBeGreaterThan(0);
        expect(income?.fixedCoverageBps).toBe(
            Math.floor(((income?.monthlyAverageMinor ?? 0) * 10_000) / (body.spending?.fixedAverageMinor ?? 1))
        );
        expect(income?.groceriesMonths).toBe(Math.floor(105_000 / (income?.groceriesAverageMinor ?? 1)));
    });

    it('proventos: mais de 5.000 operações nos 12 meses não cortam o total', async () => {
        const owner: Account = await harness.signUp('income-many');
        const importId: string = await importOperations(owner, [{ kind: 'income', tradeDate: dayOf(2, 28), grossMinor: 1_000 }]);
        await harness.pg.query(
            `INSERT INTO "InvestmentOperations" ("id","companyId","importId","assetId","kind","tradeDate","quantity","unitPrice","grossMinor","currency","appliedToPosition","fingerprint")
             SELECT gen_random_uuid(),$1,$2::uuid,$3,CASE WHEN n % 10 = 0 THEN 'income' ELSE 'buy' END,$4::date,1,1,100,'BRL',false,$2::text || '-bulk-' || n
             FROM generate_series(1, 5200) AS n`,
            [owner.company.id, importId, assetIds['ITUB4'], dayOf(2, 1)]
        );

        const body: SustainBody = await sustain(owner);

        expect(body.income).toMatchObject({ state: 'short_history', months: 2, totalMinor: 1_000 + 520 * 100 });
    });

    it('proventos: história curta só com o total, sem história e outra moeda', async () => {
        const short: Account = await harness.signUp('income-short');
        await loadSpending(short);
        await importOperations(short, [
            { kind: 'buy', tradeDate: dayOf(3), grossMinor: 500_000 },
            { kind: 'income', tradeDate: dayOf(2), grossMinor: 4_000 },
            { kind: 'income', tradeDate: dayOf(1), currency: 'USD', grossMinor: 1_000, grossBrlMinor: 5_500 },
            { kind: 'income', tradeDate: dayOf(1), currency: 'USD', grossMinor: 2_000 }
        ]);
        const manual: Account = await harness.signUp('income-manual');
        await addPosition(manual, 'ITUB4', '1000');

        const shortBody: SustainBody = await sustain(short);
        const manualBody: SustainBody = await sustain(manual);

        expect(shortBody.income).toMatchObject({
            state: 'short_history',
            months: 3,
            totalMinor: 9_500,
            monthlyAverageMinor: null,
            fixedCoverageBps: null,
            groceriesMonths: null,
            excludedCount: 1,
            sources: { operations: 2, ledger: 0 }
        });
        expect(manualBody.income).toMatchObject({ state: 'no_history', months: 0, totalMinor: null });
    });

    it('proventos: só a Negociação não conta história; o registro da Vera conta desde que chegou (#517)', async () => {
        const negotiation: Account = await harness.signUp('income-negotiation');
        await loadSpending(negotiation);
        await importOperations(negotiation, [
            { kind: 'buy', tradeDate: dayOf(13), grossMinor: 500_000 },
            { kind: 'buy', tradeDate: dayOf(6), grossMinor: 200_000 }
        ]);
        const recorded: Account = await harness.signUp('income-negotiation-ledger');
        await importOperations(recorded, [{ kind: 'buy', tradeDate: dayOf(13), grossMinor: 500_000 }]);
        await recordLedger(recorded, dayOf(2, 20), 30_000);

        const negotiationBody: SustainBody = await sustain(negotiation);
        const recordedBody: SustainBody = await sustain(recorded);

        expect(negotiationBody.income).toMatchObject({ state: 'no_history', months: 0, totalMinor: null, fixedCoverageBps: null });
        expect(recordedBody.income).toMatchObject({
            state: 'short_history',
            months: 2,
            fromMonth: monthsAgo(2),
            totalMinor: 30_000,
            monthlyAverageMinor: null,
            sources: { operations: 0, ledger: 1 }
        });
    });

    it('proventos: Investimentos desligado tira o bloco; Gastos desligado tira só o que depende dos gastos', async () => {
        const owner: Account = await harness.signUp('income-modules');
        await loadSpending(owner);
        await importOperations(owner, [
            { kind: 'buy', tradeDate: dayOf(12), grossMinor: 500_000 },
            { kind: 'income', tradeDate: dayOf(2), grossMinor: 60_000 }
        ]);

        await modules(owner, { spending: false });
        const investmentsOnly: SustainBody = await sustain(owner);
        await modules(owner, { spending: true, portfolio: false });
        const spendingOnly: SustainBody = await sustain(owner);

        expect(investmentsOnly.income).toMatchObject({
            state: 'ready',
            totalMinor: 60_000,
            monthlyAverageMinor: 5_000,
            fixedCoverageBps: null,
            groceriesAverageMinor: null,
            groceriesMonths: null
        });
        expect(spendingOnly.income).toBeNull();
    });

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
            income: null,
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
