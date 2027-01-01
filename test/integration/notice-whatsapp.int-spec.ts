import { Injectable, Module, OnModuleInit } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { AppContext } from '../../src/core/context/app-context.port';
import { EnqueueMailRequest, MailerPort } from '../../src/core/mail/mailer.port';
import { QueueEnvelope } from '../../src/core/queue/queue.types';
import { PaidUsageMeter } from '../../src/core/usage/services/paid-usage-meter.service';
import { CapReachedError } from '../../src/core/usage/usage.errors';
import { NoticeDeliveryApplication } from '../../src/modules/notices/application/notice-delivery.application';
import { NoticesApplicationModule } from '../../src/modules/notices/application/notices-application.module';
import { NoticeMessageDomain } from '../../src/modules/notices/domain/notice-message.domain';
import { NoticeData, NoticeLine } from '../../src/modules/notices/domain/notices.types';
import { NoticeCenterService } from '../../src/modules/notices/services/notice-center.service';
import { NoticeClock } from '../../src/modules/notices/services/notice-clock.service';
import { NoticesAccountExporter, NoticesExport } from '../../src/modules/notices/services/notices-account.exporter';
import { NoticesMemberLifecycle } from '../../src/modules/notices/services/notices-member.lifecycle';
import { NoticeTypeRegistry } from '../../src/modules/notices/services/notice-type.registry';
import { PlanContractService } from '../../src/modules/plans/services/plan-contract.service';
import { InboundMessageHandler } from '../../src/modules/whatsapp/access/queue/inbound.handler';
import { MessageSendHandler } from '../../src/modules/whatsapp/access/queue/send.handler';
import { WebhookReceivedHandler } from '../../src/modules/whatsapp/access/queue/webhook.handler';
import { ChannelMaintenanceApplication } from '../../src/modules/whatsapp/application/channel-maintenance.application';
import { MockOutbox, MockSentMessage } from '../../src/modules/whatsapp/services/mock-outbox.service';
import { OutboundFailureRegistry } from '../../src/modules/whatsapp/services/outbound-failure.registry';
import { SignatureVerifier } from '../../src/modules/whatsapp/services/signature.verifier';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedUsdRate } from './support/portfolio-seed';
import { CapturingPublisher, PublishedMessage } from './support/queue';

const BILL: string = 'wa_probe_bill';
const PAYMENT: string = 'wa_probe_payment';
const PHONE_ID: string = '104857600000463';
const APP_SECRET: string = 'hosted-app-secret-notices-4f5e6d';
const HEADERS: Record<string, string> = { 'content-type': 'application/json' };
const ENV: Record<string, string> = {
    DEPLOYMENT_MODE: 'hosted',
    WHATSAPP_ACCESS_TOKEN: 'hosted-token-notices-4f5e6d7c',
    WHATSAPP_PHONE_NUMBER_ID: PHONE_ID,
    WHATSAPP_VERIFY_TOKEN: 'hosted-verify-notices-4f5e',
    WHATSAPP_APP_SECRET: APP_SECRET,
    WHATSAPP_WABA_ID: '200000000000463',
    WHATSAPP_DISPLAY_NUMBER: '+55 11 4000-0000',
    WHATSAPP_PRICE_TABLE: JSON.stringify({
        utility: { currency: 'BRL', amount: '0.04', date: '2026-01-01', source: 'tabela de teste' }
    }),
    NOTICES_DELIVERY_ENABLED: 'true',
    NOTICES_WHATSAPP_ENABLED: 'true',
    NOTICES_WHATSAPP_MAX_TEMPLATES_MONTH: '3',
    NOTICES_WINDOW_START_HOUR: '0',
    NOTICES_WINDOW_END_HOUR: '24',
    NOTICES_DELIVERY_WAIT_MINUTES: '0'
};

function probeLine(data: NoticeData): NoticeLine {
    return { text: data['text'] ?? '', path: '/spending/recurring' };
}

@Injectable()
class ProbeWhatsAppTypes implements OnModuleInit {
    public constructor(private readonly registry: NoticeTypeRegistry) {}

    public onModuleInit(): void {
        this.registry.register({ type: BILL, template: 'probe', group: 'bills', priority: 1, line: probeLine });
        this.registry.register({ type: PAYMENT, template: 'probe', group: 'income_maturity', priority: 3, line: probeLine });
    }
}

@Module({ imports: [NoticesApplicationModule], providers: [ProbeWhatsAppTypes] })
class ProbeWhatsAppModule {}

interface IssuedBody {
    readonly code: string;
}

interface NoticeMessageRow {
    readonly id: string;
    readonly channel: string;
    readonly format: string | null;
    readonly status: string;
    readonly body: string;
    readonly providerMessageId: string | null;
}

interface ChannelBody {
    readonly current: string;
    readonly options: readonly string[];
}

function todayIn(zone: string): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function inboundBody(from: string, wamid: string, message: Record<string, unknown>): string {
    return JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
            {
                id: 'entry-1',
                changes: [
                    {
                        field: 'messages',
                        value: {
                            messaging_product: 'whatsapp',
                            metadata: { phone_number_id: PHONE_ID },
                            messages: [{ from, id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), ...message }]
                        }
                    }
                ]
            }
        ]
    });
}

describe('avisos da central pelo WhatsApp para o Premium (driver mock)', () => {
    const publisher: CapturingPublisher = new CapturingPublisher();
    const signer: SignatureVerifier = new SignatureVerifier();
    let harness: AllocationHarness;
    let outbox: MockOutbox;
    let enqueue: MockInstance<(request: EnqueueMailRequest) => Promise<void>>;
    let clock: MockInstance<() => Date>;
    let currentDate: string = todayIn('America/Sao_Paulo');
    let mails: EnqueueMailRequest[];
    let cursor: number = 0;
    let counter: number = 0;
    let phoneCounter: number = 0;

    function at(date: string): void {
        currentDate = date;
        clock.mockReturnValue(new Date(`${date}T15:00:00Z`));
    }

    function envelopeOf(message: PublishedMessage, companyId: string | null): QueueEnvelope {
        return {
            type: message.type,
            requestId: 'int-notices-wa',
            companyId,
            occurredAt: new Date().toISOString(),
            trace: {},
            payload: message.payload
        };
    }

    async function companyOf(table: string, id: string): Promise<string> {
        const rows = await harness.pg.query<{ companyId: string }>(`SELECT "companyId" FROM "${table}" WHERE "id" = $1`, [id]);
        return rows.rows[0]?.companyId ?? '';
    }

    async function inWorker<T>(fn: () => Promise<T>): Promise<T> {
        return harness.inCompany('00000000-0000-7000-8000-000000000000', fn);
    }

    async function run(message: PublishedMessage): Promise<void> {
        const payload = message.payload as { messageId?: string };
        if (message.type === 'whatsapp.webhook.received') {
            await inWorker(async () => harness.app.get(WebhookReceivedHandler, { strict: false }).handle(envelopeOf(message, null)));
        }
        if (message.type === 'whatsapp.inbound.received') {
            await inWorker(async () => harness.app.get(InboundMessageHandler, { strict: false }).handle(envelopeOf(message, null)));
        }
        if (message.type === 'whatsapp.send.requested') {
            const companyId: string = await companyOf('WhatsAppMessages', payload.messageId ?? '');
            await harness.inCompany(companyId, async () =>
                harness.app.get(MessageSendHandler, { strict: false }).handle(envelopeOf(message, companyId))
            );
        }
    }

    async function drain(): Promise<void> {
        while (cursor < publisher.published.length) {
            const message: PublishedMessage = publisher.published[cursor] as PublishedMessage;
            cursor += 1;
            await run(message);
        }
    }

    async function post(from: string, message: Record<string, unknown>): Promise<void> {
        counter += 1;
        const raw: string = inboundBody(from, `wamid.ntc.${String(counter)}`, message);
        const response = await harness.callText(
            'POST',
            '/whatsapp/webhook',
            { ...HEADERS, 'x-hub-signature-256': signer.sign(raw, APP_SECRET) },
            raw
        );
        expect(response.status).toBe(200);
        await drain();
    }

    async function tapTemplate(from: string, payload: string): Promise<void> {
        await post(from, { type: 'button', button: { payload, text: 'x' } });
    }

    async function premium(account: Account): Promise<Account> {
        const contracts: PlanContractService = harness.app.get(PlanContractService, { strict: false });
        await harness.inCompany(account.company.id, async () => {
            await contracts.open('premium', { startsAt: new Date(), subscriptionId: crypto.randomUUID() });
        });
        return account;
    }

    async function linked(label: string): Promise<{ account: Account; phone: string }> {
        phoneCounter += 1;
        const phone: string = `55119997${String(phoneCounter).padStart(5, '0')}`;
        const account: Account = await premium(await harness.signUp(label));
        const issued = await harness.call<IssuedBody>(account.token, 'POST', '/whatsapp/link/code', { consent: true });
        await post(phone, { type: 'text', text: { body: `VINCULAR ${issued.body.code}` } });
        return { account, phone };
    }

    async function closeWindow(phone: string): Promise<void> {
        await harness.pg.query(
            'UPDATE "WhatsAppMessages" SET "sentAt" = now() - interval \'25 hours\' WHERE "peer" = $1 AND "direction" = \'in\'',
            [phone]
        );
    }

    async function raise(account: Account, type: string, text: string): Promise<void> {
        await harness.inCompany(account.company.id, async () =>
            harness.app.get(NoticeCenterService, { strict: false }).raise(account.company.id, {
                type,
                key: crypto.randomUUID(),
                data: { text },
                expiresOn: currentDate,
                userId: account.user.id
            })
        );
    }

    async function deliver(account: Account): Promise<NoticeMessageRow> {
        const context: AppContext = harness.app.get(AppContext);
        const delivery: NoticeDeliveryApplication = harness.app.get(NoticeDeliveryApplication, { strict: false });
        await context.run({ requestId: 'worker', locale: 'pt-BR' }, async () =>
            delivery.deliver(account.company.id, account.user.id, currentDate)
        );
        await drain();
        const rows = await harness.pg.query<NoticeMessageRow>(
            'SELECT "id","channel","format","status","body","providerMessageId" FROM "NoticeMessages" WHERE "userId" = $1 ORDER BY "createdAt" DESC LIMIT 1',
            [account.user.id]
        );
        return rows.rows[0] as NoticeMessageRow;
    }

    function outboxTo(phone: string): MockSentMessage[] {
        return outbox.list().filter((entry: MockSentMessage): boolean => entry.to === phone);
    }

    async function interactiveChoices(phone: string): Promise<string[]> {
        const rows = await harness.pg.query<{ payload: { choices: { id: string }[] } }>(
            'SELECT "payload" FROM "WhatsAppMessages" WHERE "peer" = $1 AND "kind" = \'interactive\' ORDER BY "createdAt" DESC LIMIT 1',
            [phone]
        );
        return (rows.rows[0]?.payload.choices ?? []).map((choice: { id: string }): string => choice.id);
    }

    async function noticeUsage(account: Account): Promise<{ referenceId: string; detail: { category?: string } }[]> {
        const rows = await harness.pg.query<{ referenceId: string; detail: { category?: string } }>(
            'SELECT "referenceId","detail" FROM "PaidUsageEntries" WHERE "companyId" = $1 AND "task" = \'notice\'',
            [account.company.id]
        );
        return rows.rows;
    }

    function mailsTo(account: Account): EnqueueMailRequest[] {
        return mails.filter((mail: EnqueueMailRequest): boolean => mail.to.email === account.user.email);
    }

    beforeAll(async () => {
        Object.assign(process.env, ENV);
        harness = await AllocationHarness.start('notice_whatsapp', publisher, [ProbeWhatsAppModule]);
        await seedUsdRate(harness);
        outbox = harness.app.get(MockOutbox, { strict: false });
        enqueue = vi.spyOn(harness.app.get(MailerPort, { strict: false }), 'enqueue');
        clock = vi.spyOn(harness.app.get(NoticeClock, { strict: false }), 'now');
        at(todayIn('America/Sao_Paulo'));
        const maintenance: ChannelMaintenanceApplication = harness.app.get(ChannelMaintenanceApplication, { strict: false });
        await inWorker(async () => maintenance.syncTemplates());
        await inWorker(async () => maintenance.syncTemplates());
    });

    afterAll(async () => {
        clock.mockRestore();
        for (const key of Object.keys(ENV)) {
            Reflect.deleteProperty(process.env, key);
        }
        await harness.stop();
    });

    beforeEach(() => {
        mails = [];
        at(todayIn('America/Sao_Paulo'));
        enqueue.mockReset();
        enqueue.mockImplementation((request: EnqueueMailRequest): Promise<void> => {
            mails.push(request);
            return Promise.resolve();
        });
    });

    it('com a chave ligada, a sincronização cadastra vera_aviso e vera_resumo como utilidade, e o vínculo fala dos avisos', async () => {
        const rows = await harness.pg.query<{ name: string; language: string; status: string; category: string | null }>(
            'SELECT "name","language","status","category" FROM "WhatsAppTemplateRegistrations" WHERE "name" IN (\'vera_aviso\', \'vera_resumo\') ORDER BY "name","language"'
        );
        expect(rows.rows).toEqual([
            { name: 'vera_aviso', language: 'en', status: 'approved', category: 'UTILITY' },
            { name: 'vera_aviso', language: 'pt_BR', status: 'approved', category: 'UTILITY' },
            { name: 'vera_resumo', language: 'en', status: 'approved', category: 'UTILITY' },
            { name: 'vera_resumo', language: 'pt_BR', status: 'approved', category: 'UTILITY' }
        ]);
        const { phone } = await linked('wa-link-text');
        expect(outboxTo(phone).at(-1)?.body).toContain('toque em "Não avisar mais" ou mude em Configurações › Avisos');
    });

    it('janela aberta: a entrega sai como texto com o botão "Não avisar mais", sem e-mail e sem custo', async () => {
        const { account, phone } = await linked('wa-open');
        await raise(account, PAYMENT, 'Hoje cai o provento de ITUB4: cerca de R$ 84,20 para você.');
        await raise(account, BILL, 'Amanhã vence Conta de luz: R$ 189,90.');

        const message: NoticeMessageRow = await deliver(account);

        expect(message).toMatchObject({ channel: 'whatsapp', format: 'text', status: 'delivered' });
        expect(outboxTo(phone).at(-1)).toMatchObject({
            kind: 'interactive',
            body: 'Amanhã vence Conta de luz: R$ 189,90.\nHoje cai o provento de ITUB4: cerca de R$ 84,20 para você.'
        });
        expect(await interactiveChoices(phone)).toEqual([`ntc:stop:${message.id}`]);
        expect(mailsTo(account)).toEqual([]);
        expect(await noticeUsage(account)).toEqual([]);
        const notices = await harness.pg.query<{ channel: string; status: string }>(
            'SELECT "channel","status" FROM "Notices" WHERE "messageId" = $1',
            [message.id]
        );
        expect(notices.rows).toEqual([
            { channel: 'whatsapp', status: 'sent' },
            { channel: 'whatsapp', status: 'sent' }
        ]);
    });

    it('janela fechada: sai o template vera_aviso com o título, lança um template de utilidade, e "Ver detalhes" devolve o texto sem novo template', async () => {
        const { account, phone } = await linked('wa-closed');
        await closeWindow(phone);
        await raise(account, BILL, 'Amanhã vence Conta de luz: R$ 189,90.');
        await raise(account, PAYMENT, 'Hoje cai o provento de ITUB4.');

        const message: NoticeMessageRow = await deliver(account);

        expect(message).toMatchObject({ channel: 'whatsapp', format: 'template', status: 'delivered' });
        expect(outboxTo(phone).at(-1)).toMatchObject({
            kind: 'template',
            body: 'vera_aviso:Amanhã vence Conta de luz: R$ 189,90. E mais 1 aviso.'
        });
        expect(await noticeUsage(account)).toEqual([{ referenceId: message.id, detail: { category: 'utility' } }]);
        expect(mailsTo(account)).toEqual([]);

        const templatesBefore: number = outboxTo(phone).filter((entry: MockSentMessage) => entry.kind === 'template').length;
        await tapTemplate(phone, `ntc:details:${message.id}`);

        expect(outboxTo(phone).at(-1)).toMatchObject({
            kind: 'text',
            body: 'Amanhã vence Conta de luz: R$ 189,90.\nHoje cai o provento de ITUB4.'
        });
        expect(outboxTo(phone).filter((entry: MockSentMessage) => entry.kind === 'template')).toHaveLength(templatesBefore);
    });

    it('"Não avisar mais" desliga o grupo do primeiro aviso da mensagem e a Vera confirma com o grupo e onde religar', async () => {
        const { account, phone } = await linked('wa-stop');
        await raise(account, BILL, 'Amanhã vence Conta de luz: R$ 189,90.');
        await raise(account, PAYMENT, 'Hoje cai o provento de ITUB4.');
        const message: NoticeMessageRow = await deliver(account);

        await tapTemplate(phone, `ntc:stop:${message.id}`);

        expect(outboxTo(phone).at(-1)?.body).toBe(
            'Pronto, não vou mais avisar sobre Contas a pagar. Para ligar de novo, vá em Configurações › Avisos no app da Vera.'
        );
        const preferences = await harness.call<{ groups: { key: string; enabled: boolean }[] }>(
            account.token,
            'GET',
            '/notifications/preferences'
        );
        const groups: Map<string, boolean> = new Map(preferences.body.groups.map((group) => [group.key, group.enabled]));
        expect(groups.get('bills')).toBe(false);
        expect(groups.get('income_maturity')).toBe(true);
    });

    it('GET traz o canal; PATCH troca para e-mail e a entrega sai por e-mail; WhatsApp sem Premium ou sem vínculo responde 422', async () => {
        const { account } = await linked('wa-channel');
        const before = await harness.call<{ channel: ChannelBody }>(account.token, 'GET', '/notifications/preferences');
        expect(before.body.channel).toEqual({ current: 'whatsapp', options: ['whatsapp', 'email'] });

        const changed = await harness.call<ChannelBody>(account.token, 'PATCH', '/notifications/channel', { channel: 'email' });
        expect(changed).toMatchObject({ status: 200, body: { current: 'email', options: ['whatsapp', 'email'] } });
        await raise(account, BILL, 'Amanhã vence Conta de luz: R$ 189,90.');
        expect(await deliver(account)).toMatchObject({ channel: 'email', format: null });
        expect(mailsTo(account)).toHaveLength(1);
        const exported: NoticesExport = await harness.inCompany(account.company.id, async () =>
            harness.app.get(NoticesAccountExporter, { strict: false }).exportAll(account.company.id)
        );
        expect(exported.channels).toEqual([{ userId: account.user.id, channel: 'email', updatedAt: expect.any(String) }]);
        await harness.inCompany(account.company.id, async () =>
            harness.app.get(NoticesMemberLifecycle, { strict: false }).onMemberRemoved(account.user.id)
        );
        const left = await harness.pg.query('SELECT 1 FROM "NoticeChannelChoices" WHERE "userId" = $1', [account.user.id]);
        expect(left.rows).toEqual([]);

        const free: Account = await harness.signUp('wa-free');
        const refused = await harness.call<{ type: string }>(free.token, 'PATCH', '/notifications/channel', { channel: 'whatsapp' });
        expect(refused).toMatchObject({ status: 422, body: { type: 'notices.channel_unavailable' } });
        const unlinked: Account = await premium(await harness.signUp('wa-unlinked'));
        const noLink = await harness.call<{ type: string }>(unlinked.token, 'PATCH', '/notifications/channel', { channel: 'whatsapp' });
        expect(noLink.status).toBe(422);
        const freeView = await harness.call<{ channel: ChannelBody }>(free.token, 'GET', '/notifications/preferences');
        expect(freeView.body.channel).toEqual({ current: 'email', options: ['email'] });
    });

    it('Free e Premium sem vínculo recebem por e-mail, na mesma entrega', async () => {
        const free: Account = await harness.signUp('wa-free-mail');
        const unlinked: Account = await premium(await harness.signUp('wa-nolink-mail'));
        for (const account of [free, unlinked]) {
            await raise(account, BILL, 'Amanhã vence Conta de luz: R$ 189,90.');
            expect(await deliver(account)).toMatchObject({ channel: 'email', status: 'delivered' });
            expect(mailsTo(account)).toHaveLength(1);
        }
    });

    it('template fora de utilidade (marketing) é indisponível: o aviso sai por e-mail e nada é lançado', async () => {
        const { account, phone } = await linked('wa-marketing');
        await closeWindow(phone);
        await harness.pg.query('UPDATE "WhatsAppTemplateRegistrations" SET "category" = \'MARKETING\' WHERE "name" = \'vera_aviso\'');
        try {
            await raise(account, BILL, 'Amanhã vence Conta de luz: R$ 189,90.');
            const message: NoticeMessageRow = await deliver(account);

            expect(message).toMatchObject({ channel: 'email', format: null, status: 'delivered' });
            expect(mailsTo(account)).toHaveLength(1);
            expect(await noticeUsage(account)).toEqual([]);
        } finally {
            await harness.pg.query('UPDATE "WhatsAppTemplateRegistrations" SET "category" = \'UTILITY\' WHERE "name" = \'vera_aviso\'');
        }
    });

    it('teto de templates no mês atingido, ou cota paga esgotada: o aviso sai por e-mail', async () => {
        const capped = await linked('wa-cap');
        await closeWindow(capped.phone);
        const month: string = todayIn('America/Sao_Paulo').slice(0, 7);
        const firstDay: string = `${month}-01`;
        const midMonth: string = `${month}-15`;
        at(midMonth);
        for (const slot of [1, 2, 3]) {
            await harness.pg.query(
                `INSERT INTO "NoticeMessages" ("id","companyId","userId","kind","localDate","slot","channel","status","title","body","format")
                 VALUES (gen_random_uuid(), $1, $2, 'notice', $3, $4, 'whatsapp', 'delivered', 't', 'b', 'template')`,
                [capped.account.company.id, capped.account.user.id, firstDay, slot + 10]
            );
        }
        const messages: NoticeMessageDomain = harness.app.get(NoticeMessageDomain, { strict: false });
        const usedOnFirst: number = await harness.inCompany(capped.account.company.id, async () =>
            messages.templatesOfUserBetween(capped.account.user.id, firstDay, firstDay)
        );
        expect(usedOnFirst).toBe(3);
        await raise(capped.account, BILL, 'Amanhã vence Conta de luz: R$ 189,90.');
        expect(await deliver(capped.account)).toMatchObject({ channel: 'email' });
        expect(mailsTo(capped.account)).toHaveLength(1);

        const broke = await linked('wa-quota');
        await closeWindow(broke.phone);
        const room = vi
            .spyOn(harness.app.get(PaidUsageMeter, { strict: false }), 'assertRoom')
            .mockRejectedValueOnce(new CapReachedError('whatsapp', null, null));
        await raise(broke.account, BILL, 'Amanhã vence Conta de luz: R$ 189,90.');
        expect(await deliver(broke.account)).toMatchObject({ channel: 'email' });
        expect(mailsTo(broke.account)).toHaveLength(1);
        room.mockRestore();
    });

    it('falha definitiva do envio pelo WhatsApp: a mensagem volta à central e sai por e-mail uma vez', async () => {
        const { account } = await linked('wa-failed');
        await raise(account, BILL, 'Amanhã vence Conta de luz: R$ 189,90.');
        const message: NoticeMessageRow = await deliver(account);
        expect(message).toMatchObject({ channel: 'whatsapp' });
        const failure = {
            messageId: message.providerMessageId as string,
            companyId: account.company.id,
            kind: 'interactive',
            errorCode: '131026'
        };

        await harness.inCompany(account.company.id, async () =>
            harness.app.get(OutboundFailureRegistry, { strict: false }).notify(failure)
        );
        await harness.inCompany(account.company.id, async () =>
            harness.app.get(OutboundFailureRegistry, { strict: false }).notify(failure)
        );

        expect(mailsTo(account)).toHaveLength(1);
        expect(mailsTo(account)[0]?.reference).toBe(`notice-message-${message.id}`);
        const after = await harness.pg.query<{ channel: string; format: string | null }>(
            'SELECT "channel","format" FROM "NoticeMessages" WHERE "id" = $1',
            [message.id]
        );
        expect(after.rows[0]).toEqual({ channel: 'email', format: null });
    });
});
