import { Injectable, Module, OnModuleInit } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { AppContext } from '../../src/core/context/app-context.port';
import { EnqueueMailRequest, MailerPort } from '../../src/core/mail/mailer.port';
import { BaseCommand } from '../../src/core/queue/base.command';
import { AccountDataRegistry } from '../../src/modules/identity/services/account-data.registry';
import { MemberDepartureRegistry } from '../../src/modules/identity/services/member-departure.registry';
import { DeliveryOutcome, NoticeDeliveryApplication } from '../../src/modules/notices/application/notice-delivery.application';
import { NoticesApplicationModule } from '../../src/modules/notices/application/notices-application.module';
import { noticesConfig, NoticesSettings } from '../../src/modules/notices/config/notices.config';
import { NoticeTypeWithoutLineError } from '../../src/modules/notices/domain/notices.errors';
import { NoticeData, NoticeLine, RaiseNoticeRequest, RaiseOutcome } from '../../src/modules/notices/domain/notices.types';
import { NoticeCenterService } from '../../src/modules/notices/services/notice-center.service';
import { NoticeClock } from '../../src/modules/notices/services/notice-clock.service';
import { deliveryJobId } from '../../src/modules/notices/services/notice-delivery-publisher.service';
import { summaryJobId } from '../../src/modules/notices/services/notice-summary-publisher.service';
import { NoticeService } from '../../src/modules/notices/services/notice.service';
import { NoticesAccountEraser } from '../../src/modules/notices/services/notices-account.eraser';
import { NoticeTypeRegistry } from '../../src/modules/notices/services/notice-type.registry';
import { NOTICES_DAILY_LINES_PROP, NOTICES_DAILY_TEMPLATE } from '../../src/modules/notices/templates/notices-daily.templates';
import { MESSAGE_TYPES, QUEUES } from '../../src/shared/constants/queues.constants';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness } from './support/allocation-harness';
import { CapturingPublisher, PublishedMessage } from './support/queue';

const BILL: string = 'center_bill';
const MATURITY: string = 'center_maturity';
const GOAL: string = 'center_goal';
const EVENT: string = 'center_event';
const PLAIN: string = 'center_plain';

function probeLine(data: NoticeData, locale: string): NoticeLine {
    return { text: `${locale === 'en' ? 'EN' : 'PT'} ${data['text'] ?? ''}`, path: '/spending/recurring' };
}

@Injectable()
class ProbeCenterTypes implements OnModuleInit {
    public constructor(private readonly registry: NoticeTypeRegistry) {}

    public onModuleInit(): void {
        this.registry.register({ type: BILL, template: 'probe', group: 'bills', priority: 1, line: probeLine });
        this.registry.register({ type: MATURITY, template: 'probe', group: 'income_maturity', priority: 2, line: probeLine });
        this.registry.register({ type: GOAL, template: 'probe', group: 'goals', priority: 4, line: probeLine });
        this.registry.register({ type: EVENT, template: 'probe', group: 'portfolio_events', priority: 5, line: probeLine });
        this.registry.register({ type: PLAIN, template: 'probe', group: 'goals', priority: 4 });
    }
}

@Module({ imports: [NoticesApplicationModule], providers: [ProbeCenterTypes] })
class ProbeCenterModule {}

interface NoticeStateRow {
    readonly type: string;
    readonly status: string;
    readonly reason: string | null;
    readonly userId: string;
}

interface FeedBody {
    readonly items: readonly {
        readonly type: string;
        readonly text: string;
        readonly path: string;
        readonly sent: boolean;
        readonly seen: boolean;
    }[];
    readonly unseen: number;
}

interface MessageRow {
    readonly status: string;
    readonly localDate: string;
    readonly title: string;
    readonly body: string;
}

const MINUTE_MS: number = 60_000;

describe('central de avisos com uma entrega por dia', () => {
    let harness: AllocationHarness;
    let publisher: CapturingPublisher;
    let sent: EnqueueMailRequest[];
    let enqueue: MockInstance<(request: EnqueueMailRequest) => Promise<void>>;
    let clock: MockInstance<() => Date>;

    beforeAll(async () => {
        process.env['NOTICES_DELIVERY_ENABLED'] = 'true';
        publisher = new CapturingPublisher();
        harness = await AllocationHarness.start('notice_center', publisher, [ProbeCenterModule]);
        enqueue = vi.spyOn(harness.app.get(MailerPort, { strict: false }), 'enqueue');
        clock = vi.spyOn(harness.app.get(NoticeClock, { strict: false }), 'now');
    });

    afterAll(async () => {
        Reflect.deleteProperty(process.env, 'NOTICES_DELIVERY_ENABLED');
        await harness.stop();
    });

    beforeEach(() => {
        sent = [];
        publisher.published.length = 0;
        publisher.removed.length = 0;
        enqueue.mockReset();
        enqueue.mockImplementation((request: EnqueueMailRequest): Promise<void> => {
            sent.push(request);
            return Promise.resolve();
        });
    });

    function at(iso: string): void {
        clock.mockReturnValue(new Date(iso));
    }

    async function raise(account: Account, request: Partial<RaiseNoticeRequest> & { type: string }): Promise<RaiseOutcome> {
        return harness.inCompany(account.company.id, async () =>
            harness.app.get(NoticeCenterService, { strict: false }).raise(account.company.id, {
                key: crypto.randomUUID(),
                data: { text: request.type },
                expiresOn: '2026-11-27',
                userId: account.user.id,
                ...request
            })
        );
    }

    async function deliver(account: Account, date: string): Promise<DeliveryOutcome> {
        return harness.app
            .get(AppContext)
            .run({ requestId: 'worker', locale: 'pt-BR' }, async () =>
                harness.app.get(NoticeDeliveryApplication, { strict: false }).deliver(account.company.id, account.user.id, date)
            );
    }

    function deliveries(): PublishedMessage[] {
        return publisher.ofType(MESSAGE_TYPES.noticeDeliveryDue);
    }

    function linesOf(mail: EnqueueMailRequest | undefined): string[] {
        return (JSON.parse(mail?.props[NOTICES_DAILY_LINES_PROP] ?? '[]') as { text: string }[]).map((line) => line.text);
    }

    async function states(account: Account): Promise<NoticeStateRow[]> {
        const rows = await harness.pg.query<NoticeStateRow>(
            `SELECT "type", "status", "reason", "userId" FROM "Notices" WHERE "companyId" = $1 ORDER BY "priority", "createdAt"`,
            [account.company.id]
        );
        return rows.rows;
    }

    it('em repouso não há job da central nem comando agendado do módulo de avisos', async () => {
        const account: Account = await harness.signUp('rest');
        at('2026-11-27T15:00:00Z');
        await harness.call(account.token, 'GET', '/notifications/feed');

        const commands: BaseCommand[] = harness.app
            .get(DiscoveryService)
            .getProviders()
            .map((wrapper: InstanceWrapper): unknown => wrapper.instance)
            .filter((instance: unknown): instance is BaseCommand => instance instanceof BaseCommand);

        expect(deliveries()).toEqual([]);
        expect(commands.filter((command: BaseCommand): boolean => command.queue === QUEUES.notices)).toEqual([]);
    });

    it('dois avisos às 23h viram um e-mail às 9h, na ordem de prioridade; um aviso às 14h espera o dia seguinte', async () => {
        const account: Account = await harness.signUp('night');
        at('2026-11-27T02:00:00Z');
        await raise(account, { type: GOAL, data: { text: 'objetivo' } });
        await raise(account, { type: BILL, data: { text: 'conta' } });

        const night: PublishedMessage[] = deliveries();
        expect(night).toHaveLength(2);
        expect(night[0]?.options?.jobId).toBe(deliveryJobId(account.user.id, '2026-11-27'));
        expect(night[1]?.options).toMatchObject({ delayMs: 10 * 60 * MINUTE_MS, replaceExisting: true });

        at('2026-11-27T02:30:00Z');
        const early: DeliveryOutcome = await deliver(account, '2026-11-27');
        expect(early).toEqual({ deferUntil: new Date('2026-11-27T12:00:00Z') });
        expect(sent).toEqual([]);

        at('2026-11-27T12:00:00Z');
        await deliver(account, '2026-11-27');
        expect(sent).toHaveLength(1);
        expect(sent[0]?.template).toBe(NOTICES_DAILY_TEMPLATE);
        expect(linesOf(sent[0])).toEqual(['PT conta', 'PT objetivo']);
        expect(sent[0]?.reference).toMatch(/^notice-message-/);

        publisher.published.length = 0;
        at('2026-11-27T17:00:00Z');
        await raise(account, { type: EVENT, data: { text: 'tarde' } });
        expect(deliveries()[0]?.options?.delayMs).toBe(10 * MINUTE_MS);

        at('2026-11-27T17:10:00Z');
        await deliver(account, '2026-11-27');
        expect(sent).toHaveLength(1);
        expect((await states(account)).map((row) => [row.type, row.status, row.reason])).toEqual([
            [BILL, 'sent', null],
            [GOAL, 'sent', null],
            [EVENT, 'list_only', 'daily_limit']
        ]);
        const messages = await harness.pg.query<MessageRow>(`SELECT * FROM "NoticeMessages" WHERE "companyId" = $1`, [account.company.id]);
        expect(messages.rows.map((row) => [row.status, row.localDate, row.title, row.body])).toEqual([
            ['delivered', '2026-11-27', 'PT conta', 'PT conta\nPT objetivo']
        ]);
    });

    it('um aviso ainda válido amanhã, levantado depois da mensagem do dia, sai na manhã seguinte', async () => {
        const account: Account = await harness.signUp('tomorrow');
        at('2026-11-27T15:00:00Z');
        await raise(account, { type: GOAL });
        at('2026-11-27T15:10:00Z');
        await deliver(account, '2026-11-27');
        await raise(account, { type: BILL, expiresOn: '2026-11-28' });
        publisher.published.length = 0;
        at('2026-11-27T15:20:00Z');
        await deliver(account, '2026-11-27');

        expect(deliveries()[0]?.options?.jobId).toBe(deliveryJobId(account.user.id, '2026-11-28'));
        at('2026-11-28T12:00:00Z');
        await deliver(account, '2026-11-28');
        expect(sent.map(linesOf)).toEqual([['PT center_goal'], ['PT center_bill']]);
    });

    it('com 4 pendentes leva os 3 mais importantes e, depois de 3 mensagens em 7 dias, a seguinte fica só na lista', async () => {
        const account: Account = await harness.signUp('limits');
        at('2026-11-23T15:00:00Z');
        for (const type of [EVENT, GOAL, MATURITY, BILL]) {
            await raise(account, { type, expiresOn: '2026-11-23' });
        }
        at('2026-11-23T15:10:00Z');
        await deliver(account, '2026-11-23');
        expect(linesOf(sent[0])).toEqual(['PT center_bill', 'PT center_maturity', 'PT center_goal']);

        for (const day of ['24', '25', '26']) {
            at(`2026-11-${day}T15:00:00Z`);
            await raise(account, { type: GOAL, expiresOn: `2026-11-${day}` });
            at(`2026-11-${day}T15:10:00Z`);
            await deliver(account, `2026-11-${day}`);
        }

        expect(sent).toHaveLength(3);
        const rows: NoticeStateRow[] = await states(account);
        expect(rows.filter((row) => row.status === 'list_only').map((row) => row.reason)).toEqual(['weekly_limit', 'daily_limit']);
        const feed = await harness.call<FeedBody>(account.token, 'GET', '/notifications/feed');
        expect(feed.body.items).toHaveLength(7);
        expect(feed.body.items.filter((item) => !item.sent)).toHaveLength(2);
    });

    it('não envia aviso vencido, não guarda para quem desligou o tipo e não repete a chave, nem a do caminho antigo', async () => {
        const owner: Account = await harness.signUp('rules');
        const viewer: Account = await asRole(harness, owner, 'viewer');
        await harness.call(viewer.token, 'PATCH', '/notifications/preferences', { type: GOAL, enabled: false });
        at('2026-11-27T15:00:00Z');

        const stale: RaiseOutcome = await raise(owner, { type: BILL, expiresOn: '2026-11-26' });
        const forAll: RaiseOutcome = await raise(owner, { type: GOAL, key: 'goal-1', userId: undefined });
        const again: RaiseOutcome = await raise(owner, { type: GOAL, key: 'goal-1', userId: undefined });
        await harness.inCompany(owner.company.id, async () =>
            harness.app
                .get(NoticeService, { strict: false })
                .notify(owner.company.id, { type: EVENT, key: 'old-path', props: {}, userId: owner.user.id })
        );
        const oldPath: RaiseOutcome = await raise(owner, { type: EVENT, key: 'old-path' });

        expect(stale).toEqual({ raised: 1, skipped: 0 });
        expect(forAll).toEqual({ raised: 1, skipped: 0 });
        expect(again).toEqual({ raised: 0, skipped: 1 });
        expect(oldPath).toEqual({ raised: 0, skipped: 1 });
        expect((await states(owner)).map((row) => [row.type, row.status, row.userId])).toEqual([
            [BILL, 'expired', owner.user.id],
            [GOAL, 'pending', owner.user.id]
        ]);
        expect(deliveries()).toHaveLength(1);
        await expect(raise(owner, { type: PLAIN })).rejects.toBeInstanceOf(NoticeTypeWithoutLineError);
    });

    it('a lista devolve os avisos da pessoa no idioma dela e marca como vistos; a rota de teste levanta aviso no local', async () => {
        const owner: Account = await harness.signUp('feed');
        const viewer: Account = await asRole(harness, owner, 'viewer');
        await harness.call(owner.token, 'PATCH', '/auth/me/preferences', { locale: 'en' });
        at(new Date().toISOString());

        const devRaised = await harness.call<RaiseOutcome>(owner.token, 'POST', '/notifications/_dev/notices', {
            text: 'Aviso de teste',
            priority: 3,
            path: '/portfolio/agenda'
        });
        const devViewer = await harness.call(viewer.token, 'POST', '/notifications/_dev/notices', { text: 'x' });
        const anonymous = await harness.call(null, 'GET', '/notifications/feed');
        const ownerFeed = await harness.call<FeedBody>(owner.token, 'GET', '/notifications/feed');
        const seen = await harness.call<{ seen: number }>(viewer.token, 'POST', '/notifications/feed/seen');
        const viewerFeed = await harness.call<FeedBody>(viewer.token, 'GET', '/notifications/feed');

        expect(devRaised).toMatchObject({ status: 201, body: { raised: 2, skipped: 0 } });
        expect(devViewer.status).toBe(403);
        expect(anonymous.status).toBe(401);
        expect(ownerFeed.body).toMatchObject({
            unseen: 1,
            items: [{ type: 'dev_notice', text: 'Aviso de teste', path: '/portfolio/agenda', sent: false, seen: false }]
        });
        expect(seen.body).toEqual({ seen: 1 });
        expect(viewerFeed.body).toMatchObject({ unseen: 0, items: [{ seen: true }] });

        await raise(owner, { type: BILL, expiresOn: '2099-01-01', data: { text: 'conta' } });
        const english = await harness.call<FeedBody>(owner.token, 'GET', '/notifications/feed');
        expect(english.body.items[0]?.text).toBe('EN conta');
    });

    it('falha ao enfileirar o e-mail faz o job tentar de novo com a mesma mensagem e, esgotado, deixa os avisos só na lista', async () => {
        const retried: Account = await harness.signUp('retry');
        const abandoned: Account = await harness.signUp('abandon');
        at('2026-11-27T15:00:00Z');
        await raise(retried, { type: BILL });
        await raise(abandoned, { type: GOAL });
        enqueue.mockRejectedValueOnce(new Error('queue down'));
        at('2026-11-27T15:10:00Z');

        await expect(deliver(retried, '2026-11-27')).rejects.toThrow('queue down');
        await deliver(retried, '2026-11-27');
        enqueue.mockRejectedValueOnce(new Error('queue down'));
        await expect(deliver(abandoned, '2026-11-27')).rejects.toThrow('queue down');
        await harness.app
            .get(AppContext)
            .run({ requestId: 'worker', locale: 'pt-BR' }, async () =>
                harness.app
                    .get(NoticeDeliveryApplication, { strict: false })
                    .abandon(abandoned.company.id, abandoned.user.id, '2026-11-27', new Error('queue down'))
            );

        expect(sent.map((mail) => mail.reference)).toHaveLength(1);
        expect((await states(retried)).map((row) => row.status)).toEqual(['sent']);
        expect((await states(abandoned)).map((row) => [row.status, row.reason])).toEqual([['list_only', 'failed']]);
        const messages = await harness.pg.query<{ companyId: string; status: string }>(
            `SELECT "companyId", "status" FROM "NoticeMessages" WHERE "companyId" IN ($1, $2) ORDER BY "createdAt"`,
            [retried.company.id, abandoned.company.id]
        );
        expect(messages.rows.map((row) => [row.companyId, row.status])).toEqual([
            [retried.company.id, 'delivered'],
            [abandoned.company.id, 'failed']
        ]);
    });

    it('com a entrega desligada o aviso fica só na lista e nenhum job é agendado', async () => {
        const account: Account = await harness.signUp('disabled');
        const config: NoticesSettings = harness.app.get<NoticesSettings>(noticesConfig.KEY, { strict: false });
        const original: NoticesSettings['center'] = config.center;
        Reflect.set(config, 'center', { ...original, enabled: false });
        at('2026-11-27T15:00:00Z');
        try {
            await raise(account, { type: BILL });
        } finally {
            Reflect.set(config, 'center', original);
        }

        expect(deliveries()).toEqual([]);
        expect((await states(account)).map((row) => [row.status, row.reason])).toEqual([['list_only', 'delivery_disabled']]);
    });

    it('com a entrega desligada a central não reserva a chave, e o e-mail antigo da mesma chave continua saindo', async () => {
        const account: Account = await harness.signUp('disabled-legacy');
        const config: NoticesSettings = harness.app.get<NoticesSettings>(noticesConfig.KEY, { strict: false });
        const original: NoticesSettings['center'] = config.center;
        Reflect.set(config, 'center', { ...original, enabled: false });
        at('2026-11-27T15:00:00Z');
        try {
            await raise(account, { type: EVENT, key: 'legacy-key' });
            await harness.inCompany(account.company.id, async () =>
                harness.app
                    .get(NoticeService, { strict: false })
                    .notify(account.company.id, { type: EVENT, key: 'legacy-key', props: {}, userId: account.user.id })
            );
            const again: RaiseOutcome = await raise(account, { type: EVENT, key: 'legacy-key' });
            expect(again).toEqual({ raised: 0, skipped: 1 });
        } finally {
            Reflect.set(config, 'center', original);
        }

        expect(sent).toHaveLength(1);
        expect(sent[0]?.template).toBe('probe');
        expect((await states(account)).map((row) => [row.type, row.status, row.reason])).toEqual([
            [EVENT, 'list_only', 'delivery_disabled']
        ]);
        const afterSwitch: RaiseOutcome = await raise(account, { type: EVENT, key: 'legacy-key' });
        expect(afterSwitch).toEqual({ raised: 0, skipped: 1 });
        expect(deliveries()).toEqual([]);
    });

    it('a conta que vence amanhã e o provento que cai hoje saem num e-mail só, com a conta primeiro', async () => {
        const account: Account = await harness.signUp('bill-and-income');
        at('2026-11-27T15:00:00Z');
        await raise(account, {
            type: 'portfolio_payment_today',
            data: { name: 'ITUB4', date: '2026-11-27', days: '0', amountForAccountMinor: '8420', currency: 'BRL' },
            expiresOn: '2026-11-27'
        });
        await raise(account, {
            type: 'recurring_due',
            data: { name: 'Conta de luz', amountMinor: '18990', estimate: 'true' },
            expiresOn: '2026-11-28'
        });

        at('2026-11-27T15:10:00Z');
        await deliver(account, '2026-11-27');

        expect(sent).toHaveLength(1);
        expect(linesOf(sent[0])).toEqual([
            'Amanhã vence Conta de luz: cerca de R$ 189,90.',
            'Hoje cai o provento de ITUB4: cerca de R$ 84,20 para você.'
        ]);
        expect(sent[0]?.to.email).toBe(account.user.email);
    });

    it('com a pausa o aviso fica só na lista com o motivo pausa, o pendente não sai e, desfeita a pausa, a entrega volta', async () => {
        const account: Account = await harness.signUp('pause');
        at('2026-11-27T15:00:00Z');
        await raise(account, { type: BILL });
        const paused = await harness.call<{ pausedUntil: string }>(account.token, 'POST', '/notifications/pause');
        await raise(account, { type: GOAL });
        at('2026-11-27T15:10:00Z');
        await deliver(account, '2026-11-27');
        const scheduledWhilePaused: number = deliveries().length;
        const whilePaused: NoticeStateRow[] = await states(account);
        const feed = await harness.call<FeedBody>(account.token, 'GET', '/notifications/feed');

        const resumed = await harness.call<{ pausedUntil: string | null }>(account.token, 'DELETE', '/notifications/pause');
        publisher.published.length = 0;
        at('2026-11-28T15:00:00Z');
        await raise(account, { type: MATURITY, expiresOn: '2026-11-28' });
        at('2026-11-28T15:10:00Z');
        await deliver(account, '2026-11-28');

        expect(paused).toEqual({ status: 200, body: { pausedUntil: '2026-12-04T15:00:00.000Z' } });
        expect(scheduledWhilePaused).toBe(1);
        expect(whilePaused.map((row) => [row.type, row.status, row.reason])).toEqual([
            [BILL, 'list_only', 'paused'],
            [GOAL, 'list_only', 'paused']
        ]);
        expect(feed.body.items.map((item) => [item.type, item.sent])).toEqual([
            [GOAL, false],
            [BILL, false]
        ]);
        expect(resumed).toEqual({ status: 200, body: { pausedUntil: null } });
        expect(deliveries()).toHaveLength(1);
        expect(sent).toHaveLength(1);
        expect(linesOf(sent[0])).toEqual(['PT center_maturity']);
    });

    it('a pausa vencida não precisa de ação: passado o prazo, o aviso volta a ser entregue', async () => {
        const account: Account = await harness.signUp('pause-ends');
        at('2026-11-20T15:00:00Z');
        await harness.call(account.token, 'POST', '/notifications/pause');
        at('2026-11-27T15:00:01Z');
        await raise(account, { type: BILL });
        const preferences = await harness.call<{ pausedUntil: string | null }>(account.token, 'GET', '/notifications/preferences');
        at('2026-11-27T15:10:01Z');
        await deliver(account, '2026-11-27');

        expect(preferences.body.pausedUntil).toBeNull();
        expect(deliveries()).toHaveLength(1);
        expect(linesOf(sent[0])).toEqual(['PT center_bill']);
    });

    it('a exportação traz os avisos e as mensagens, a exclusão cancela a entrega e a saída do membro apaga o que era dele', async () => {
        const owner: Account = await harness.signUp('lgpd');
        const viewer: Account = await asRole(harness, owner, 'viewer');
        at('2026-11-27T15:00:00Z');
        await raise(owner, { type: BILL, userId: undefined });
        at('2026-11-27T15:10:00Z');
        await deliver(owner, '2026-11-27');

        const sections = await harness.inCompany(owner.company.id, async () =>
            harness.app.get(AccountDataRegistry, { strict: false }).exportSections(owner.company.id)
        );
        const erased: number = await harness.inCompany(owner.company.id, async () =>
            harness.app.get(NoticesAccountEraser, { strict: false }).eraseAll(owner.company.id)
        );
        await harness.inCompany(owner.company.id, async () =>
            harness.app.get(MemberDepartureRegistry, { strict: false }).notifyRemoved(viewer.user.id)
        );

        const exported = (sections as Record<string, { notices: { userId: string; status: string }[]; messages: { body: string }[] }>)[
            'notices'
        ];
        expect(exported?.notices.map((row) => row.status).sort()).toEqual(['pending', 'sent']);
        expect(exported?.messages.map((row) => row.body)).toEqual(['PT center_bill']);
        expect(erased).toBe(2);
        expect(publisher.removed).toEqual([
            { queue: QUEUES.notices, jobId: deliveryJobId(viewer.user.id, '2026-11-27') },
            { queue: QUEUES.notices, jobId: summaryJobId(owner.company.id, '2026-11-30') }
        ]);
        expect((await states(owner)).map((row) => row.userId)).toEqual([owner.user.id]);
    });
});
