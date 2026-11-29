import { Injectable, Module, OnModuleInit } from '@nestjs/common';
import { JobSchedulerJson, Queue } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { AppContext } from '../../src/core/context/app-context.port';
import { LlmPort } from '../../src/core/llm/llm.port';
import { EnqueueMailRequest, MailerPort } from '../../src/core/mail/mailer.port';
import { DeliveryOutcome, NoticeDeliveryApplication } from '../../src/modules/notices/application/notice-delivery.application';
import { NoticesApplicationModule } from '../../src/modules/notices/application/notices-application.module';
import { NoticeData, NoticeLine, RaiseNoticeRequest } from '../../src/modules/notices/domain/notices.types';
import { NoticeCenterService } from '../../src/modules/notices/services/notice-center.service';
import { NoticeClock } from '../../src/modules/notices/services/notice-clock.service';
import { deliveryJobId } from '../../src/modules/notices/services/notice-delivery-publisher.service';
import { summaryJobId } from '../../src/modules/notices/services/notice-summary-publisher.service';
import { NoticeSummaryScheduleService } from '../../src/modules/notices/services/notice-summary-schedule.service';
import { NoticeTypeRegistry } from '../../src/modules/notices/services/notice-type.registry';
import { UnsubscribeLinkService } from '../../src/modules/notices/services/unsubscribe-link.service';
import { NOTICES_DAILY_LINES_PROP, NOTICES_DAILY_TEMPLATE } from '../../src/modules/notices/templates/notices-daily.templates';
import { PortfolioChangesApplication } from '../../src/modules/portfolio-watch/application/portfolio-changes.application';
import { RecurringNoticeDeliveryApplication } from '../../src/modules/recurring-notices/application/recurring-notice-delivery.application';
import { CategoryReaderService } from '../../src/modules/spending-categories/services/category-reader.service';
import { IncomingTransaction } from '../../src/modules/transactions/domain/transactions.types';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { TransactionsChangedService } from '../../src/modules/transactions/services/transactions-changed.service';
import { RedisConnection } from '../../src/core/queue/redis.connection';
import { bullPrefixFromEnvironment } from '../../src/shared/config/bull-prefix';
import { COMMAND_KEYS } from '../../src/shared/constants/commands.constants';
import { MESSAGE_TYPES, QUEUES } from '../../src/shared/constants/queues.constants';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedAsset } from './support/portfolio-seed';
import { CapturingPublisher, PublishedMessage } from './support/queue';

const PROBE: string = 'summary_probe';
const SUMMARY_TEMPLATE: string = 'notices-weekly-summary';
const FRIDAY: string = '2026-11-27T15:00:00Z';
const MONDAY_EARLY: string = '2026-11-30T11:00:00Z';
const MONDAY_OPEN: string = '2026-11-30T12:00:00Z';
const MONDAY_RUN: string = '2026-11-30T12:30:00Z';
const MONDAY: string = '2026-11-30';
const NEXT_MONDAY: string = '2026-12-07';

interface Bill {
    readonly name: string;
    readonly seed: SpendingSeed;
}

function probeLine(data: NoticeData): NoticeLine {
    return { text: data['text'] ?? '', path: '/spending/recurring' };
}

@Injectable()
class ProbeSummaryTypes implements OnModuleInit {
    public constructor(private readonly registry: NoticeTypeRegistry) {}

    public onModuleInit(): void {
        this.registry.register({ type: PROBE, template: 'probe', group: 'bills', priority: 1, line: probeLine });
    }
}

@Module({ imports: [NoticesApplicationModule], providers: [ProbeSummaryTypes] })
class ProbeSummaryModule {}

interface SpendingSeed {
    readonly externalId: string;
    readonly date: string;
    readonly amountMinor: number;
    readonly description: string;
    readonly category: string;
}

const RENT: Bill = {
    name: 'Aluguel',
    seed: { externalId: 'rent', date: '2026-11-01', amountMinor: -150_000, description: 'ALUGUEL APTO', category: 'housing' }
};

const SPENDING_HISTORY: readonly SpendingSeed[] = ['2026-08', '2026-09', '2026-10'].map((month: string): SpendingSeed => ({
    externalId: `ifood-${month}`,
    date: `${month}-12`,
    amountMinor: -65_000,
    description: 'PEDIDO DELIVERY',
    category: 'eating_out'
}));

interface ChainRow {
    readonly emptyWeeks: number;
    readonly scheduledFor: string | null;
    readonly lastRunOn: string | null;
}

describe('resumo semanal único pela central', () => {
    let harness: AllocationHarness;
    let publisher: CapturingPublisher;
    let sent: EnqueueMailRequest[];
    let enqueue: MockInstance<(request: EnqueueMailRequest) => Promise<void>>;
    let clock: MockInstance<() => Date>;
    let llm: MockInstance<LlmPort['generate']>;
    let stocks: string;

    beforeAll(async () => {
        process.env['NOTICES_DELIVERY_ENABLED'] = 'true';
        publisher = new CapturingPublisher();
        harness = await AllocationHarness.start('weekly_summary', publisher, [ProbeSummaryModule]);
        enqueue = vi.spyOn(harness.app.get(MailerPort, { strict: false }), 'enqueue');
        clock = vi.spyOn(harness.app.get(NoticeClock, { strict: false }), 'now');
        llm = vi.spyOn(harness.app.get(LlmPort, { strict: false }), 'generate');
        stocks = await seedAsset(
            harness,
            {
                symbol: 'RSUM3',
                classKey: 'acoes_br',
                market: 'B3',
                typeGroup: 'acoes_br',
                currency: 'BRL',
                quantity: '1',
                price: '10',
                provider: 'brapi'
            },
            false
        );
    });

    afterAll(async () => {
        Reflect.deleteProperty(process.env, 'NOTICES_DELIVERY_ENABLED');
        await harness.stop();
    });

    beforeEach(async () => {
        sent = [];
        publisher.published.length = 0;
        llm.mockClear();
        enqueue.mockReset();
        enqueue.mockImplementation((request: EnqueueMailRequest): Promise<void> => {
            sent.push(request);
            return Promise.resolve();
        });
        await harness.pg.query('DELETE FROM "MarketDocumentSummaries"');
        await harness.pg.query('DELETE FROM "MarketDocuments"');
    });

    function at(iso: string): void {
        clock.mockReturnValue(new Date(iso));
    }

    async function withPosition(label: string): Promise<Account> {
        const account: Account = await harness.signUp(label);
        const held = await harness.call(account.token, 'POST', '/positions', { assetId: stocks, quantity: '10' });
        expect(held.status).toBe(201);
        return account;
    }

    async function document(title: string, publishedAt: string, relevance: number): Promise<void> {
        const id: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "MarketDocuments" (id, source, "externalId", category, title, "publishedAt", url, status, "assetIds")
             VALUES ($1, 'cvm_ipe', $2, 'relevant_fact', $3, $4, $5, 'summarized', $6::uuid[])`,
            [id, `ext-${id}`, title, new Date(publishedAt), `https://example.com/${id}`, [stocks]]
        );
        await harness.pg.query(
            `INSERT INTO "MarketDocumentSummaries" (id, "documentId", locale, "promptVersion", summary, kind, relevance, discard)
             VALUES ($1, $2, 'pt-BR', 'v1', 'Resumo', 'relevant_fact', $3, false)`,
            [crypto.randomUUID(), id, relevance]
        );
    }

    async function ensure(account: Account): Promise<void> {
        await harness.inCompany(account.company.id, async () =>
            harness.app.get(NoticeSummaryScheduleService, { strict: false }).ensure(account.company.id)
        );
    }

    async function runSummary(account: Account, date: string = MONDAY): Promise<{ deferUntil: Date | null }> {
        return harness.app
            .get(AppContext)
            .run({ requestId: 'worker', locale: 'pt-BR' }, async () =>
                harness.app.get(NoticeDeliveryApplication, { strict: false }).runSummary(account.company.id, date)
            );
    }

    async function deliver(account: Account, date: string): Promise<DeliveryOutcome> {
        return harness.app
            .get(AppContext)
            .run({ requestId: 'worker', locale: 'pt-BR' }, async () =>
                harness.app.get(NoticeDeliveryApplication, { strict: false }).deliver(account.company.id, account.user.id, date)
            );
    }

    async function raise(account: Account, request: Partial<RaiseNoticeRequest>): Promise<void> {
        await harness.inCompany(account.company.id, async () =>
            harness.app.get(NoticeCenterService, { strict: false }).raise(account.company.id, {
                type: PROBE,
                key: crypto.randomUUID(),
                data: { text: 'Amanhã vence Conta de luz: R$ 189,90.' },
                expiresOn: MONDAY,
                userId: account.user.id,
                ...request
            })
        );
    }

    async function chainOf(account: Account): Promise<ChainRow | undefined> {
        const rows = await harness.pg.query<ChainRow>(
            `SELECT "emptyWeeks", "scheduledFor", "lastRunOn" FROM "NoticeSummaryChains" WHERE "companyId" = $1`,
            [account.company.id]
        );
        return rows.rows[0];
    }

    function summaryJobs(): PublishedMessage[] {
        return publisher.ofType(MESSAGE_TYPES.noticeSummaryDue);
    }

    function linesOf(mail: EnqueueMailRequest | undefined): string[] {
        return (JSON.parse(mail?.props[NOTICES_DAILY_LINES_PROP] ?? '[]') as { text: string }[]).map((line) => line.text);
    }

    it('nasce com o dado da conta para a segunda às 9h30, sem duplicar, e o e-mail "o que mudou" não sai mais', async () => {
        const account: Account = await withPosition('born');
        at(FRIDAY);

        await ensure(account);
        await ensure(account);

        expect(await chainOf(account)).toEqual({ emptyWeeks: 0, scheduledFor: MONDAY, lastRunOn: null });
        const jobs: PublishedMessage[] = summaryJobs();
        expect(jobs.map((job: PublishedMessage) => job.options?.jobId)).toEqual([
            summaryJobId(account.company.id, MONDAY),
            summaryJobId(account.company.id, MONDAY)
        ]);
        expect(jobs[0]?.options?.delayMs).toBe(new Date(MONDAY_RUN).getTime() - new Date(FRIDAY).getTime());

        const changes: PortfolioChangesApplication = harness.app.get(PortfolioChangesApplication, { strict: false });
        await document('Fato relevante', '2026-11-26T12:00:00Z', 3);
        expect(await changes.fanOutWeekly(new Date(MONDAY_RUN))).toBe(0);
        expect(
            await harness.inCompany(account.company.id, async () => changes.evaluateWeekly(account.company.id, new Date(MONDAY_RUN)))
        ).toBe(0);
        expect(publisher.ofType(MESSAGE_TYPES.portfolioWatchWeeklyChangesCompanyRequested)).toEqual([]);
        expect(sent).toEqual([]);
    });

    it('com a central ligada o comando semanal antigo de "o que mudou" não fica no agendador', async () => {
        const redis: RedisConnection = harness.app.get(RedisConnection, { strict: false });
        const queue: Queue = new Queue(QUEUES.portfolioWatch, { connection: redis.connection, prefix: bullPrefixFromEnvironment() });

        const keys: string[] = (await queue.getJobSchedulers()).map((scheduler: JobSchedulerJson): string => scheduler.key);
        await queue.close();

        expect(keys).toContain(COMMAND_KEYS.portfolioWatchDaily);
        expect(keys).not.toContain(COMMAND_KEYS.portfolioWatchWeeklyChanges);
    });

    it('na segunda sai uma mensagem só, com o aviso do dia primeiro e o que mudou, sem chamar o modelo; agenda a seguinte', async () => {
        const account: Account = await withPosition('monday');
        await document('Fato relevante sobre RSUM3.', '2026-11-28T12:00:00Z', 3);
        await document('Comunicado', '2026-11-27T12:00:00Z', 2);
        await document('Sem importância', '2026-11-29T12:00:00Z', 1);
        at(MONDAY_EARLY);
        await raise(account, {});
        expect(await chainOf(account)).toMatchObject({ scheduledFor: MONDAY });

        at(MONDAY_OPEN);
        await deliver(account, MONDAY);
        expect(sent).toEqual([]);

        at('2026-11-30T12:00:30Z');
        expect(await runSummary(account)).toEqual({ deferUntil: new Date(MONDAY_RUN) });
        at(MONDAY_RUN);
        publisher.published.length = 0;
        expect(await runSummary(account)).toEqual({ deferUntil: null });

        expect(sent).toHaveLength(1);
        expect(sent[0]?.template).toBe(SUMMARY_TEMPLATE);
        expect(sent[0]?.to.email).toBe(account.user.email);
        expect(sent[0]?.unsubscribeUrl).toContain('/notifications/unsubscribe/');
        expect(linesOf(sent[0])).toEqual([
            'Amanhã vence Conta de luz: R$ 189,90.',
            'Mudou na carteira: RSUM3: Fato relevante sobre RSUM3; RSUM3: Comunicado.'
        ]);
        expect(llm).not.toHaveBeenCalled();
        const notice = await harness.pg.query<{ status: string; messageId: string | null }>(
            `SELECT status, "messageId" FROM "Notices" WHERE "companyId" = $1`,
            [account.company.id]
        );
        expect(notice.rows[0]?.status).toBe('sent');
        expect(await chainOf(account)).toEqual({ emptyWeeks: 0, scheduledFor: NEXT_MONDAY, lastRunOn: MONDAY });
        expect(summaryJobs().map((job: PublishedMessage) => job.options?.jobId)).toEqual([summaryJobId(account.company.id, NEXT_MONDAY)]);

        expect(await runSummary(account)).toEqual({ deferUntil: null });
        expect(sent).toHaveLength(1);

        at('2026-11-30T18:00:00Z');
        await raise(account, { key: 'later', data: { text: 'Outro aviso.' }, expiresOn: '2026-12-01' });
        await deliver(account, MONDAY);
        expect(sent).toHaveLength(1);
        expect(publisher.ofType(MESSAGE_TYPES.noticeDeliveryDue).at(-1)?.options?.jobId).toBe(deliveryJobId(account.user.id, '2026-12-01'));
    });

    it('com Investimentos desligado não há linha de carteira; só com o aviso do dia, ele sai como a mensagem diária comum', async () => {
        const account: Account = await withPosition('no-portfolio');
        await harness.pg.query(`UPDATE "Companies" SET "portfolioModuleEnabled" = false WHERE id = $1`, [account.company.id]);
        await document('Fato relevante', '2026-11-28T12:00:00Z', 3);
        at(MONDAY_EARLY);
        await raise(account, {});

        at(MONDAY_RUN);
        publisher.published.length = 0;
        await runSummary(account);

        expect(sent).toEqual([]);
        const daily: PublishedMessage[] = publisher.ofType(MESSAGE_TYPES.noticeDeliveryDue);
        expect(daily.map((job: PublishedMessage) => job.options?.jobId)).toEqual([deliveryJobId(account.user.id, MONDAY)]);
        at('2026-11-30T12:40:00Z');
        await deliver(account, MONDAY);
        expect(sent.map((mail: EnqueueMailRequest) => mail.template)).toEqual([NOTICES_DAILY_TEMPLATE]);
        expect(linesOf(sent[0])).toEqual(['Amanhã vence Conta de luz: R$ 189,90.']);
    });

    it('sem nenhuma linha nada sai; quatro semanas vazias seguidas param a corrente, e um fato novo a religa', async () => {
        const account: Account = await withPosition('empty');
        at(FRIDAY);
        await ensure(account);

        const mondays: string[] = ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'];
        for (const monday of mondays) {
            at(`${monday}T12:30:00Z`);
            await runSummary(account, monday);
        }

        expect(sent).toEqual([]);
        expect(await chainOf(account)).toEqual({ emptyWeeks: 4, scheduledFor: null, lastRunOn: '2026-12-21' });
        expect(summaryJobs().at(-1)?.payload).toEqual({ companyId: account.company.id, date: '2026-12-21' });

        at('2026-12-22T15:00:00Z');
        const scheduler: NoticeSummaryScheduleService = harness.app.get(NoticeSummaryScheduleService, { strict: false });
        expect(await harness.inCompany(account.company.id, async () => scheduler.backfill(account.company.id))).toBe(false);
        await ensure(account);
        expect(await chainOf(account)).toEqual({ emptyWeeks: 0, scheduledFor: '2026-12-28', lastRunOn: '2026-12-21' });
    });

    it('o backfill do boot agenda a conta com posição sem zerar a contagem', async () => {
        const account: Account = await withPosition('backfill');
        at(FRIDAY);
        const scheduler: NoticeSummaryScheduleService = harness.app.get(NoticeSummaryScheduleService, { strict: false });

        expect(
            await harness.app.get(AppContext).run({ requestId: 'worker', locale: 'pt-BR' }, async () => scheduler.backfillAll())
        ).toBeGreaterThan(0);
        expect(await chainOf(account)).toEqual({ emptyWeeks: 0, scheduledFor: MONDAY, lastRunOn: null });
        expect(summaryJobs().some((job: PublishedMessage) => job.options?.jobId === summaryJobId(account.company.id, MONDAY))).toBe(true);
    });

    it('quem desligou os dois e-mails semanais não recebe o resumo; o link do e-mail antigo desliga o resumo; o tipo antigo some da lista', async () => {
        const muted: Account = await withPosition('legacy-off');
        for (const type of ['recurring_week', 'portfolio_weekly_changes']) {
            expect((await harness.call(muted.token, 'PATCH', '/notifications/preferences', { type, enabled: false })).status).toBe(200);
        }
        const preferences = await harness.call<{ items: { type: string; enabled: boolean }[] }>(
            muted.token,
            'GET',
            '/notifications/preferences'
        );
        expect(preferences.body.items.map((item) => item.type)).not.toContain('portfolio_weekly_changes');
        expect(preferences.body.items.find((item) => item.type === 'weekly_summary')?.enabled).toBe(false);

        await document('Fato relevante', '2026-11-28T12:00:00Z', 3);
        at(FRIDAY);
        await ensure(muted);
        at(MONDAY_RUN);
        await runSummary(muted);
        expect(sent).toEqual([]);

        const reader: Account = await withPosition('legacy-link');
        const url: string = harness.app
            .get(UnsubscribeLinkService, { strict: false })
            .urlFor({ companyId: reader.company.id, userId: reader.user.id, type: 'portfolio_weekly_changes' });
        const token: string = url.split('/').at(-1) ?? '';
        expect((await harness.call(null, 'POST', `/notifications/unsubscribe/${token}`)).status).toBe(200);
        const after = await harness.call<{ items: { type: string; enabled: boolean }[] }>(
            reader.token,
            'GET',
            '/notifications/preferences'
        );
        expect(after.body.items.find((item) => item.type === 'weekly_summary')?.enabled).toBe(false);
    });

    async function withSpending(label: string, closedWeek: readonly SpendingSeed[], bills: readonly Bill[] = [RENT]): Promise<Account> {
        const account: Account = await harness.signUp(label);
        const company: string = account.company.id;
        const bank = await harness.inCompany(company, async () =>
            harness.app.get(FinancialAccountService, { strict: false }).upsertProviderAccount({
                provider: 'pluggy',
                externalId: `checking-${company}`,
                kind: 'checking',
                name: 'Conta corrente',
                currency: 'BRL'
            })
        );
        const seeds: SpendingSeed[] = [...SPENDING_HISTORY, ...bills.map((bill: Bill): SpendingSeed => bill.seed), ...closedWeek];
        const items: IncomingTransaction[] = seeds.map((seed: SpendingSeed): IncomingTransaction => ({
            externalId: seed.externalId,
            date: seed.date,
            amountMinor: seed.amountMinor,
            currency: 'BRL',
            description: seed.description
        }));
        await harness.inCompany(company, async () => {
            await harness.app.get(CategoryReaderService, { strict: false }).listForCompany();
            await harness.app.get(TransactionIngestionService, { strict: false }).ingest({ accountId: bank.id, source: 'pluggy', items });
        });
        for (const seed of seeds) {
            await harness.pg.query(
                `UPDATE "Transactions" SET "categoryId" = (SELECT id FROM "SpendingCategories" WHERE "companyId" = $1 AND "systemKey" = $2)
                 WHERE "companyId" = $1 AND "externalId" = $3`,
                [company, seed.category, seed.externalId]
            );
        }
        for (const bill of bills) {
            const row = await harness.pg.query<{ id: string }>(
                `SELECT id FROM "Transactions" WHERE "companyId" = $1 AND "externalId" = $2`,
                [company, bill.seed.externalId]
            );
            const series = await harness.call(account.token, 'POST', '/spending/recurring', {
                fromTransactionId: row.rows[0]?.id,
                name: bill.name
            });
            expect(series.status).toBe(201);
        }
        return account;
    }

    it('com Gastos na conta, o resumo leva as contas da semana, o gasto contra a média e o que fugiu, nesta ordem; sem extrato em dia, só as contas', async () => {
        const fresh: Account = await withSpending('spending-fresh', [
            { externalId: 'week-ifood', date: '2026-11-28', amountMinor: -31_000, description: 'PEDIDO DELIVERY', category: 'eating_out' },
            { externalId: 'week-market', date: '2026-11-24', amountMinor: -20_000, description: 'SUPERMERCADO', category: 'groceries' }
        ]);
        const stale: Account = await withSpending('spending-stale', [
            {
                externalId: 'week-thursday',
                date: '2026-11-26',
                amountMinor: -31_000,
                description: 'PEDIDO DELIVERY',
                category: 'eating_out'
            }
        ]);
        at(FRIDAY);
        await ensure(fresh);
        await ensure(stale);

        at(MONDAY_RUN);
        await runSummary(fresh);
        await runSummary(stale);

        expect(sent.map((mail: EnqueueMailRequest) => mail.template)).toEqual([SUMMARY_TEMPLATE, SUMMARY_TEMPLATE]);
        expect(linesOf(sent[0])).toEqual([
            'Conta desta semana: Aluguel, R$ 1.500,00, na terça.',
            'Você gastou R$ 510,00 na semana passada. Sua média por semana é R$ 149,60.',
            'Delivery e restaurantes foi o que mais fugiu: R$ 310,00, contra R$ 149,60 de costume.'
        ]);
        expect(linesOf(sent[1])).toEqual(['Conta desta semana: Aluguel, R$ 1.500,00, na terça.']);
        expect(llm).not.toHaveBeenCalled();
    });

    it('com o extrato atrasado, a conta esperada na semana anterior não entra nas contas desta semana', async () => {
        const internet: Bill = {
            name: 'Internet',
            seed: { externalId: 'internet', date: '2026-11-03', amountMinor: -12_000, description: 'INTERNET FIBRA', category: 'housing' }
        };
        const gym: Bill = {
            name: 'Academia',
            seed: { externalId: 'gym', date: '2026-11-10', amountMinor: -9_000, description: 'ACADEMIA MENSAL', category: 'housing' }
        };
        const account: Account = await withSpending('spending-late', [], [internet, gym]);
        at(FRIDAY);
        await ensure(account);

        at(`${NEXT_MONDAY}T12:30:00Z`);
        await runSummary(account, NEXT_MONDAY);

        expect(sent.map((mail: EnqueueMailRequest) => mail.template)).toEqual([SUMMARY_TEMPLATE]);
        expect(linesOf(sent[0])).toEqual(['Conta desta semana: Academia, R$ 90,00, na quinta.']);
    });

    it('com Gastos desligado nenhuma linha de gastos aparece; as contas da semana não têm mais e-mail próprio nem interruptor', async () => {
        const account: Account = await withSpending('spending-off', [
            { externalId: 'week-ifood', date: '2026-11-28', amountMinor: -31_000, description: 'PEDIDO DELIVERY', category: 'eating_out' }
        ]);
        await harness.pg.query(`UPDATE "Companies" SET "spendingModuleEnabled" = false WHERE id = $1`, [account.company.id]);
        at(FRIDAY);
        await ensure(account);
        publisher.published.length = 0;
        const recurring: RecurringNoticeDeliveryApplication = harness.app.get(RecurringNoticeDeliveryApplication, { strict: false });
        await harness.app
            .get(AppContext)
            .run({ requestId: 'worker', locale: 'pt-BR' }, async () => recurring.scheduleCompany(account.company.id));
        await harness.app
            .get(AppContext)
            .run({ requestId: 'worker', locale: 'pt-BR' }, async () => recurring.sendWeek(account.company.id, MONDAY));

        at(MONDAY_RUN);
        await runSummary(account);

        expect(sent).toEqual([]);
        expect(publisher.ofType(MESSAGE_TYPES.recurringWeekDue)).toEqual([]);
        const preferences = await harness.call<{ items: { type: string }[]; groups: { key: string; types: string[] }[] }>(
            account.token,
            'GET',
            '/notifications/preferences'
        );
        expect(preferences.body.items.map((item) => item.type)).not.toContain('recurring_week');
        expect(preferences.body.groups.find((group) => group.key === 'weekly_summary')?.types).toEqual(['weekly_summary']);

        const url: string = harness.app
            .get(UnsubscribeLinkService, { strict: false })
            .urlFor({ companyId: account.company.id, userId: account.user.id, type: 'recurring_week' });
        expect((await harness.call(null, 'POST', `/notifications/unsubscribe/${url.split('/').at(-1) ?? ''}`)).status).toBe(200);
        const after = await harness.call<{ items: { type: string; enabled: boolean }[] }>(
            account.token,
            'GET',
            '/notifications/preferences'
        );
        expect(after.body.items.find((item) => item.type === 'weekly_summary')?.enabled).toBe(false);
    });

    it('uma mudança nas transações da conta também faz o resumo nascer', async () => {
        const account: Account = await harness.signUp('spending-only');
        at(FRIDAY);

        await harness.inCompany(account.company.id, async () => harness.app.get(TransactionsChangedService, { strict: false }).notify());

        expect(await chainOf(account)).toEqual({ emptyWeeks: 0, scheduledFor: MONDAY, lastRunOn: null });
    });
});
