import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SustainMilestonesApplication } from '../../src/modules/self-sustain/application/sustain-milestones.application';
import { SustainMilestoneOutcome } from '../../src/modules/self-sustain/domain/sustain-milestone.types';
import { IncomingTransaction } from '../../src/modules/transactions/domain/transactions.types';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { SpendingDataset, SpendingDatasetService } from '../../src/modules/transactions/services/spending-dataset.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { DateUtil } from '../../src/shared/utils/date.util';
import { Account, AllocationHarness } from './support/allocation-harness';
import { NOTICE_STATES_SQL, NoticeStateRow, withNoticeDelivery } from './support/notice-delivery';
import { seedPrototypeAssets, seedQuote } from './support/portfolio-seed';
import { CapturingPublisher } from './support/queue';

const QUANTITY: number = 1_000;
const CENTS: number = 100;
const RATE_FACTOR: number = 300;
const DELIVERY_MESSAGE: string = 'notices.delivery.due';

interface SustainBody {
    readonly spending: { averageMinor: number | null } | null;
    readonly coverage: { totalBps: number } | null;
}

interface FeedBody {
    readonly items: { type: string; text: string; path: string }[];
}

interface LearnBody {
    readonly items: { type: string; month?: string; sustainCoveragePct?: number | null }[];
}

describe('marcos da cobertura no sino e no Raio-X', () => {
    let harness: AllocationHarness;
    let publisher: CapturingPublisher;
    let ingestion: TransactionIngestionService;
    let accounts: FinancialAccountService;
    let dataset: SpendingDataset;
    let assetIds: Record<string, string>;

    beforeAll(async () => {
        publisher = new CapturingPublisher();
        harness = await AllocationHarness.start('sustain_milestones', publisher);
        ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        accounts = harness.app.get(FinancialAccountService, { strict: false });
        dataset = new SpendingDatasetService().build(DateUtil.localDateIn(DateUtil.BRAZIL_TIMEZONE));
        assetIds = await seedPrototypeAssets(harness);
    });

    afterAll(async () => {
        await harness.stop();
    });

    beforeEach(() => {
        publisher.published.length = 0;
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

    async function sustain(owner: Account): Promise<SustainBody> {
        const response = await harness.call<SustainBody>(owner.token, 'GET', '/sustain');
        expect(response.status).toBe(200);
        return response.body;
    }

    async function coverTimes(averageMinor: number, monthsOfSpending: number): Promise<void> {
        const price: string = (Math.ceil((averageMinor * monthsOfSpending) / QUANTITY) / CENTS).toFixed(2);
        await seedQuote(harness, assetIds['ITUB4'] ?? '', price, 'BRL', 'brapi', DateUtil.todayInBrazil());
    }

    async function recordMonth(owner: Account, month: string): Promise<SustainMilestoneOutcome> {
        const application: SustainMilestonesApplication = harness.app.get(SustainMilestonesApplication, { strict: false });
        return withNoticeDelivery(harness.app, async () =>
            harness.inCompany(owner.company.id, async () => application.recordMonth(owner.company.id, month))
        );
    }

    async function bell(owner: Account): Promise<FeedBody['items']> {
        const response = await harness.call<FeedBody>(owner.token, 'GET', '/notifications/feed');
        expect(response.status).toBe(200);
        return response.body.items.filter((item) => item.type === 'self_sustain_milestone');
    }

    async function seedReview(owner: Account, month: string): Promise<void> {
        const payload = {
            month,
            baseCurrency: 'BRL',
            byClass: [],
            benchmarks: {
                cdi: { state: 'no_data', returnPct: null, referenceMonth: null },
                ipca: { state: 'no_data', returnPct: null, referenceMonth: null },
                ibovespa: { state: 'no_data', returnPct: null, referenceMonth: null }
            },
            topGainers: [],
            topLosers: [],
            income: { amountMinor: 0, source: 'ledger' },
            concentration: { topIssuers: [], sectors: [], fgcExposure: { overLimitMinor: 0, groups: [] } },
            coverage: { reason: 'no_operations', message: null, generatedAt: new Date().toISOString() }
        };
        await harness.pg.query(`INSERT INTO "MonthlyReviews" (id, "companyId", month, payload) VALUES ($1, $2, $3, $4::jsonb)`, [
            crypto.randomUUID(),
            owner.company.id,
            month,
            JSON.stringify(payload)
        ]);
    }

    async function reviewCoverage(owner: Account): Promise<(number | null | undefined)[]> {
        const response = await harness.call<LearnBody>(owner.token, 'GET', '/learn/feed?filter=assets');
        expect(response.status).toBe(200);
        return response.body.items.filter((item) => item.type === 'review').map((item) => item.sustainCoveragePct);
    }

    it('avisa no sino só o marco novo, uma vez, o mais alto num salto, e só no app', async () => {
        const owner: Account = await harness.signUp('milestones');
        await loadSpending(owner);
        const added = await harness.call(owner.token, 'POST', '/positions', { assetId: assetIds['ITUB4'], quantity: String(QUANTITY) });
        expect(added.status).toBe(201);
        const averageMinor: number = (await sustain(owner)).spending?.averageMinor ?? 0;
        expect(averageMinor).toBeGreaterThan(0);

        await coverTimes(averageMinor, 0.15 * RATE_FACTOR + 1);
        expect(await recordMonth(owner, '2026-09')).toBe('notified');
        expect(await recordMonth(owner, '2026-09')).toBe('unchanged');
        expect(await recordMonth(owner, '2026-10')).toBe('unchanged');
        expect((await bell(owner)).map((item) => item.text)).toEqual(['Seus investimentos já pagam 10% dos seus gastos.']);

        await coverTimes(averageMinor, 0.6 * RATE_FACTOR + 1);
        expect(await recordMonth(owner, '2026-11')).toBe('notified');
        const lines = await bell(owner);
        expect(lines.map((item) => item.text)).toEqual([
            'Seus investimentos já pagam 50% dos seus gastos.',
            'Seus investimentos já pagam 10% dos seus gastos.'
        ]);
        expect(lines.every((item) => item.path === '/spending')).toBe(true);

        const states: NoticeStateRow[] = (await harness.pg.query<NoticeStateRow>(NOTICE_STATES_SQL, [owner.company.id])).rows;
        expect(states.map((row) => [row.key, row.status, row.reason])).toEqual([
            ['vera:self_sustain_milestone:1000', 'list_only', 'in_app_only'],
            ['vera:self_sustain_milestone:5000', 'list_only', 'in_app_only']
        ]);
        expect(publisher.ofType(DELIVERY_MESSAGE)).toHaveLength(0);
    });

    it('o post do Raio-X traz a cobertura guardada do mês, e nada com Gastos desligado ou mês sem número', async () => {
        const owner: Account = await harness.signUp('review-line');
        await loadSpending(owner);
        const added = await harness.call(owner.token, 'POST', '/positions', { assetId: assetIds['ITUB4'], quantity: String(QUANTITY) });
        expect(added.status).toBe(201);
        const averageMinor: number = (await sustain(owner)).spending?.averageMinor ?? 0;
        await coverTimes(averageMinor, 0.05 * RATE_FACTOR + 1);
        await seedReview(owner, '2026-09');
        await seedReview(owner, '2026-10');

        expect(await recordMonth(owner, '2026-10')).toBe('unchanged');
        const stored: number = (await sustain(owner)).coverage?.totalBps ?? -1;

        expect(await reviewCoverage(owner)).toEqual([stored / CENTS, null]);
        expect(await bell(owner)).toHaveLength(0);

        const off = await harness.call(owner.token, 'PATCH', '/account/modules', { spending: false });
        expect(off.status).toBe(200);
        expect(await reviewCoverage(owner)).toEqual([null, null]);
        expect(await recordMonth(owner, '2026-11')).toBe('not_ready');
    });
});
