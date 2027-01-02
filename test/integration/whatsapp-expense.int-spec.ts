import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppContext } from '../../src/core/context/app-context.port';
import { MockLlmDriver } from '../../src/core/llm/drivers/mock-llm.driver';
import { MockTranscriptionDriver } from '../../src/core/llm/drivers/mock-transcription.driver';
import { JsonObject } from '../../src/core/llm/llm.types';
import { QueueEnvelope } from '../../src/core/queue/queue.types';
import { UserDomain } from '../../src/modules/identity/domain/user.domain';
import { User } from '../../src/modules/identity/domain/identity.types';
import { AuthTokens, SessionIssuerPort } from '../../src/modules/identity/ports/session-issuer.port';
import { PlanContractService } from '../../src/modules/plans/services/plan-contract.service';
import { MonthlyCategoryNet, TransactionAggregatesService } from '../../src/modules/transactions/services/transaction-aggregates.service';
import { ManualExpenseProposal, ManualExpenseService } from '../../src/modules/transactions/services/manual-expense.service';
import { TransactionCreateExecutor } from '../../src/modules/transactions/services/manual-expense.tools';
import { InboundMessageHandler } from '../../src/modules/whatsapp/access/queue/inbound.handler';
import { MessageSendHandler } from '../../src/modules/whatsapp/access/queue/send.handler';
import { WebhookReceivedHandler } from '../../src/modules/whatsapp/access/queue/webhook.handler';
import { syntheticVoiceNote } from '../../src/modules/whatsapp/domain/ogg';
import { MockMediaStore } from '../../src/modules/whatsapp/services/mock-media.service';
import { MockOutbox, MockSentMessage } from '../../src/modules/whatsapp/services/mock-outbox.service';
import { SignatureVerifier } from '../../src/modules/whatsapp/services/signature.verifier';
import { TurnAnsweredHandler } from '../../src/modules/whatsapp-chat/access/queue/answer.handler';
import { TranscriptionRequestedHandler } from '../../src/modules/whatsapp-chat/access/queue/transcription.handler';
import { TurnRequestedHandler } from '../../src/modules/whatsapp-chat/access/queue/turn.handler';
import { allowModel } from './support/ai-consent';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedUsdRate } from './support/portfolio-seed';
import { CapturingPublisher, PublishedMessage } from './support/queue';

interface IssuedBody {
    readonly code: string;
}

interface AccountRow {
    readonly id: string;
    readonly name: string;
    readonly kind: string;
    readonly provider: string | null;
}

interface TransactionRow {
    readonly accountId: string;
    readonly source: string;
    readonly amountMinor: string;
    readonly currency: string;
    readonly description: string;
    readonly categorySource: string;
    readonly externalId: string;
}

const HEADERS: Record<string, string> = { 'content-type': 'application/json' };
const PHONE_ID: string = '104857600000086';
const APP_SECRET: string = 'hosted-app-secret-expense-1a2b';
const HOSTED_ENV: Record<string, string> = {
    DEPLOYMENT_MODE: 'hosted',
    WHATSAPP_ACCESS_TOKEN: 'hosted-token-expense-1a2b3c',
    WHATSAPP_PHONE_NUMBER_ID: PHONE_ID,
    WHATSAPP_VERIFY_TOKEN: 'hosted-verify-expense-1a2b',
    WHATSAPP_APP_SECRET: APP_SECRET,
    WHATSAPP_WABA_ID: '200000000000086',
    WHATSAPP_DISPLAY_NUMBER: '+55 11 4000-0000',
    LLM_REPEAT_LIMIT: '1000'
};

function nowSeconds(): string {
    return String(Math.floor(Date.now() / 1000));
}

function bodyOf(from: string, wamid: string, message: Record<string, unknown>): string {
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
                            messages: [{ from, id: wamid, timestamp: nowSeconds(), ...message }]
                        }
                    }
                ]
            }
        ]
    });
}

function nextFridayAtTen(): { readonly local: string; readonly dayMonth: string } {
    const parts: Intl.DateTimeFormatPart[] = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short'
    }).formatToParts(new Date());
    const part = (type: string): string => parts.find((entry) => entry.type === type)?.value ?? '';
    const weekday: number = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(part('weekday'));
    const ahead: number = (5 - weekday + 7) % 7 || 7;
    const date: Date = new Date(Date.UTC(Number(part('year')), Number(part('month')) - 1, Number(part('day')) + ahead));
    const iso: string = date.toISOString().slice(0, 10);
    return { local: `${iso}T10:00`, dayMonth: `${iso.slice(8, 10)}/${iso.slice(5, 7)}` };
}

function monthOfToday(): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).format(new Date());
}

describe('gasto lançado pela conversa do WhatsApp (hospedada, drivers mock)', () => {
    const publisher: CapturingPublisher = new CapturingPublisher();
    const signer: SignatureVerifier = new SignatureVerifier();
    let harness: AllocationHarness;
    let outbox: MockOutbox;
    let llm: MockLlmDriver;
    let cursor: number = 0;
    let counter: number = 0;

    async function companyOf(table: string, id: string): Promise<string> {
        const rows = await harness.pg.query<{ companyId: string }>(`SELECT "companyId" FROM "${table}" WHERE "id" = $1`, [id]);
        return rows.rows[0]?.companyId ?? '';
    }

    function envelopeOf(message: PublishedMessage, companyId: string | null): QueueEnvelope {
        return {
            type: message.type,
            requestId: 'int-test',
            companyId,
            occurredAt: new Date().toISOString(),
            trace: {},
            payload: message.payload
        };
    }

    async function inWorker<T>(fn: () => Promise<T>): Promise<T> {
        return harness.inCompany('00000000-0000-7000-8000-000000000000', fn);
    }

    async function run(message: PublishedMessage): Promise<void> {
        if (message.type === 'whatsapp.webhook.received') {
            await inWorker(async () => harness.app.get(WebhookReceivedHandler, { strict: false }).handle(envelopeOf(message, null)));
        }
        if (message.type === 'whatsapp.inbound.received') {
            await inWorker(async () => harness.app.get(InboundMessageHandler, { strict: false }).handle(envelopeOf(message, null)));
        }
        if (message.type === 'whatsapp.send.requested') {
            const companyId: string = await companyOf('WhatsAppMessages', (message.payload as { messageId: string }).messageId);
            await harness.inCompany(companyId, async () =>
                harness.app.get(MessageSendHandler, { strict: false }).handle(envelopeOf(message, companyId))
            );
        }
        await runChat(message);
    }

    async function runChat(message: PublishedMessage): Promise<void> {
        const linkId: string | undefined = (message.payload as { linkId?: string }).linkId;
        if (linkId === undefined) {
            return;
        }
        const companyId: string = await companyOf('WhatsAppLinks', linkId);
        const envelope: QueueEnvelope = envelopeOf(message, companyId);
        if (message.type === 'whatsapp.turn.requested') {
            await harness.inCompany(companyId, async () => harness.app.get(TurnRequestedHandler, { strict: false }).handle(envelope));
        }
        if (message.type === 'whatsapp.turn.answered') {
            await harness.inCompany(companyId, async () => harness.app.get(TurnAnsweredHandler, { strict: false }).handle(envelope));
        }
        if (message.type === 'whatsapp.transcription.requested') {
            await harness.inCompany(companyId, async () =>
                harness.app.get(TranscriptionRequestedHandler, { strict: false }).handle(envelope)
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

    async function post(raw: string): Promise<void> {
        const response = await harness.callText(
            'POST',
            '/whatsapp/webhook',
            { ...HEADERS, 'x-hub-signature-256': signer.sign(raw, APP_SECRET) },
            raw
        );
        expect(response.status).toBe(200);
        await drain();
    }

    async function say(from: string, text: string): Promise<void> {
        counter += 1;
        await post(bodyOf(from, `wamid.expense.${String(counter)}`, { type: 'text', text: { body: text } }));
    }

    async function speak(from: string, transcript: string): Promise<void> {
        counter += 1;
        const wamid: string = `wamid.expense.voice.${String(counter)}`;
        const bytes: Uint8Array = syntheticVoiceNote(3, new TextEncoder().encode(wamid));
        harness.app.get(MockTranscriptionDriver, { strict: false }).answerFor(bytes, transcript);
        const mediaId: string = harness.app.get(MockMediaStore, { strict: false }).put(bytes, 'audio/ogg; codecs=opus');
        await post(bodyOf(from, wamid, { type: 'audio', audio: { id: mediaId, mime_type: 'audio/ogg; codecs=opus', voice: true } }));
    }

    async function tap(from: string, id: string): Promise<void> {
        counter += 1;
        await post(
            bodyOf(from, `wamid.expense.${String(counter)}`, {
                type: 'interactive',
                interactive: { type: 'button_reply', button_reply: { id, title: 'x' } }
            })
        );
    }

    function bodiesTo(phone: string): (string | null)[] {
        return outbox
            .list()
            .filter((entry: MockSentMessage): boolean => entry.to === phone)
            .map((entry: MockSentMessage): string | null => entry.body);
    }

    async function yesButtonOf(phone: string): Promise<string> {
        const rows = await harness.pg.query<{ payload: { choices: { id: string }[] } }>(
            'SELECT "payload" FROM "WhatsAppMessages" WHERE "peer" = $1 AND "kind" = \'interactive\' ORDER BY "createdAt" DESC LIMIT 1',
            [phone]
        );
        return rows.rows[0]?.payload.choices[0]?.id ?? '';
    }

    async function premium(account: Account): Promise<Account> {
        const contracts: PlanContractService = harness.app.get(PlanContractService, { strict: false });
        await harness.inCompany(account.company.id, async () => {
            await contracts.open('premium', { startsAt: new Date(), subscriptionId: crypto.randomUUID() });
        });
        return allowModel(harness, account);
    }

    async function linkWith(token: string, phone: string): Promise<void> {
        const issued = await harness.call<IssuedBody>(token, 'POST', '/whatsapp/link/code', { consent: true });
        await say(phone, `VINCULAR ${issued.body.code}`);
    }

    async function linked(label: string, phone: string): Promise<Account> {
        const account: Account = await premium(await harness.signUp(label));
        await linkWith(account.token, phone);
        return account;
    }

    async function viewerOf(owner: Account): Promise<Account> {
        const users: UserDomain = harness.app.get(UserDomain, { strict: false });
        const issuer: SessionIssuerPort = harness.app.get(SessionIssuerPort, { strict: false });
        const user: User = await harness.inCompany(owner.company.id, async () =>
            users.createMember({
                email: `viewer-${crypto.randomUUID()}@example.com`,
                name: 'Pessoa leitura',
                role: 'viewer',
                emailVerifiedAt: new Date(),
                termsAcceptedAt: new Date()
            })
        );
        const tokens: AuthTokens = await harness.inCompany(owner.company.id, async () =>
            issuer.issueForNewLogin(user, { ip: '203.0.113.9', userAgent: 'int-test' }, 'google', 'app')
        );
        return { company: owner.company, user, token: tokens.accessToken };
    }

    async function asUser<T>(account: Account, fn: () => Promise<T>): Promise<T> {
        return harness.app
            .get(AppContext)
            .run({ requestId: 'test', companyId: account.company.id, userId: account.user.id, locale: 'pt-BR' }, fn);
    }

    async function cashAccounts(account: Account): Promise<AccountRow[]> {
        const rows = await harness.pg.query<AccountRow>(
            'SELECT "id","name","kind","provider" FROM "FinancialAccounts" WHERE "companyId" = $1 AND "deletedAt" IS NULL ORDER BY "createdAt"',
            [account.company.id]
        );
        return rows.rows;
    }

    async function transactionsOf(account: Account): Promise<TransactionRow[]> {
        const rows = await harness.pg.query<TransactionRow>(
            'SELECT "accountId","source","amountMinor","currency","description","categorySource","externalId" FROM "Transactions" WHERE "companyId" = $1 AND "deletedAt" IS NULL ORDER BY "createdAt"',
            [account.company.id]
        );
        return rows.rows;
    }

    async function proposalOf(account: Account, amount: number, description: string): Promise<JsonObject> {
        const proposal: ManualExpenseProposal = await asUser(account, async () =>
            harness.app.get(ManualExpenseService, { strict: false }).propose({ amount, description })
        );
        if (proposal.status !== 'proposed') {
            throw new Error(`expected a proposal, got ${proposal.status}`);
        }
        return proposal.payload;
    }

    async function confirm(account: Account, payload: JsonObject): Promise<string | null> {
        return asUser(account, async () => harness.app.get(TransactionCreateExecutor, { strict: false }).execute(payload));
    }

    function proposeCall(input: JsonObject, reply: string = 'Aguardo a sua confirmação.'): void {
        llm.enqueue({ text: '', toolUses: [{ toolUseId: `e${String(counter)}`, name: 'transaction_create', input }] });
        llm.enqueue(reply);
    }

    beforeAll(async () => {
        Object.assign(process.env, HOSTED_ENV);
        harness = await AllocationHarness.start('whatsapp_expense', publisher);
        await seedUsdRate(harness);
        outbox = harness.app.get(MockOutbox, { strict: false });
        llm = harness.app.get(MockLlmDriver, { strict: false });
    });

    afterAll(async () => {
        for (const key of Object.keys(HOSTED_ENV)) {
            Reflect.deleteProperty(process.env, key);
        }
        await harness.stop();
    });

    it('"gastei 80 reais no mercado" vira proposta; "sim" grava uma saída manual na conta Dinheiro, que entra nos totais do mês', async () => {
        const phone: string = '5511999993001';
        const account: Account = await linked('expense-owner', phone);
        proposeCall({ amount: 80, description: 'mercado' });

        await say(phone, 'gastei 80 reais no mercado');

        expect(bodiesTo(phone).at(-1)).toBe('Lançar R$ 80,00 em Mercado (Mercado), hoje, na conta Dinheiro?');
        expect(await transactionsOf(account)).toEqual([]);
        expect(await cashAccounts(account)).toEqual([]);

        await say(phone, 'sim');
        await say(phone, 'sim');

        expect(bodiesTo(phone)).toContain('Lançado: R$ 80,00 em Mercado, hoje.');
        const accounts: AccountRow[] = await cashAccounts(account);
        expect(accounts).toMatchObject([{ name: 'Dinheiro', kind: 'cash', provider: null }]);
        const rows: TransactionRow[] = await transactionsOf(account);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            accountId: accounts[0]?.id,
            source: 'manual',
            amountMinor: '-8000',
            currency: 'BRL',
            description: 'Mercado'
        });
        expect(rows[0]?.externalId).toMatch(/^manual:[0-9a-f-]{36}$/);
        const month: string = monthOfToday();
        const totals: readonly MonthlyCategoryNet[] = await harness.inCompany(account.company.id, async () =>
            harness.app.get(TransactionAggregatesService, { strict: false }).monthlyNetByCategory({ fromMonth: month, toMonth: month })
        );
        expect(totals.reduce((sum: number, entry: MonthlyCategoryNet): number => sum + entry.outflowMinor, 0)).toBe(-8000);
        const listed = await harness.call<{ accounts: { kind: string; source: string }[] }>(account.token, 'GET', '/spending/accounts');
        expect(listed.status).toBe(200);
        expect(listed.body.accounts).toMatchObject([{ kind: 'cash', source: 'file' }]);
    });

    it('o segundo lançamento reusa a conta Dinheiro mesmo renomeada, e o botão Confirmar grava uma vez só', async () => {
        const phone: string = '5511999993002';
        const account: Account = await linked('expense-rename', phone);
        await confirm(account, await proposalOf(account, 10, 'padaria'));
        const cash: AccountRow | undefined = (await cashAccounts(account))[0];
        const renamed = await harness.call(account.token, 'PATCH', `/spending/accounts/${cash?.id ?? ''}`, { name: 'Carteira' });
        expect(renamed.status).toBe(200);
        proposeCall({ amount: 32.5, description: 'uber' });
        await say(phone, 'paguei 32,50 de uber');
        const yes: string = await yesButtonOf(phone);

        await tap(phone, yes);
        await tap(phone, yes);

        expect(bodiesTo(phone)).toContain('Lançado: R$ 32,50 em Uber, hoje.');
        expect(await cashAccounts(account)).toMatchObject([{ id: cash?.id, name: 'Carteira', kind: 'cash' }]);
        expect((await transactionsOf(account)).map((row: TransactionRow): string => row.amountMinor)).toEqual(['-1000', '-3250']);
    });

    it('dois primeiros lançamentos em paralelo criam uma conta Dinheiro só; a mesma proposta confirmada duas vezes grava uma vez', async () => {
        const account: Account = await premium(await harness.signUp('expense-race'));
        const first: JsonObject = await proposalOf(account, 15, 'café');
        const second: JsonObject = await proposalOf(account, 25, 'almoço');

        await Promise.all([confirm(account, first), confirm(account, second), confirm(account, first)]);

        expect(await cashAccounts(account)).toHaveLength(1);
        expect((await transactionsOf(account)).map((row: TransactionRow): string => row.amountMinor).sort()).toEqual(['-1500', '-2500']);
    });

    it('o papel Leitura não recebe proposta e, se o papel cair depois da proposta, a confirmação recusa', async () => {
        const owner: Account = await premium(await harness.signUp('expense-viewer'));
        const phone: string = '5511999993004';
        const viewer: Account = await viewerOf(owner);
        await linkWith(viewer.token, phone);
        proposeCall({ amount: 80, description: 'mercado' }, 'Quem tem o papel Leitura não lança gastos. Peça a um Editor da conta.');

        await say(phone, 'gastei 80 reais no mercado');

        const pending = await harness.pg.query('SELECT 1 FROM "WhatsAppPendingActions" WHERE "companyId" = $1', [owner.company.id]);
        expect(pending.rowCount).toBe(0);
        expect(bodiesTo(phone).at(-1)).toBe('Quem tem o papel Leitura não lança gastos. Peça a um Editor da conta.');
        const payload: JsonObject = await proposalOf(owner, 5, 'banca');
        expect(await confirm(viewer, payload)).toBe('Quem tem o papel Leitura não lança gastos. Peça a um Editor da conta.');
        expect(await transactionsOf(owner)).toEqual([]);
        expect(await cashAccounts(owner)).toEqual([]);
    });

    it('com Gastos desligado não há proposta', async () => {
        const account: Account = await premium(await harness.signUp('expense-off'));
        await harness.pg.query('UPDATE "Companies" SET "spendingModuleEnabled" = false WHERE "id" = $1', [account.company.id]);

        const proposal: ManualExpenseProposal = await asUser(account, async () =>
            harness.app.get(ManualExpenseService, { strict: false }).propose({ amount: 80, description: 'mercado' })
        );

        expect(proposal).toEqual({
            status: 'module_off',
            say: 'Os Gastos estão desligados nesta conta. Ligue em Configurações › Módulos.'
        });
    });

    it('duas companies não veem a conta Dinheiro nem o lançamento uma da outra', async () => {
        const left: Account = await premium(await harness.signUp('expense-left'));
        const right: Account = await premium(await harness.signUp('expense-right'));
        await confirm(left, await proposalOf(left, 40, 'farmácia'));

        const rightAccounts = await harness.call<{ accounts: unknown[] }>(right.token, 'GET', '/spending/accounts');
        const leftAccounts = await harness.call<{ accounts: unknown[] }>(left.token, 'GET', '/spending/accounts');

        expect(rightAccounts.body.accounts).toEqual([]);
        expect(leftAccounts.body.accounts).toHaveLength(1);
        expect(await transactionsOf(right)).toEqual([]);
        await confirm(right, await proposalOf(right, 12, 'feira'));
        expect(await cashAccounts(right)).toHaveLength(1);
        expect((await cashAccounts(left))[0]?.id).not.toBe((await cashAccounts(right))[0]?.id);
    });

    it('o lançamento confirmado pela conversa é apagado pelo app, um por um, e sai dos totais do mês', async () => {
        const account: Account = await premium(await harness.signUp('expense-delete'));
        await confirm(account, await proposalOf(account, 80, 'mercado'));
        await confirm(account, await proposalOf(account, 20, 'padaria'));
        const listed = await harness.call<{ data: { id: string; source: string; amountMinor: number }[] }>(
            account.token,
            'GET',
            '/spending/transactions'
        );
        const market = listed.body.data.find((row) => row.amountMinor === -8000);

        const removed = await harness.call(account.token, 'DELETE', `/spending/transactions/${market?.id ?? ''}`);

        expect(market?.source).toBe('manual');
        expect(removed.status).toBe(204);
        expect((await transactionsOf(account)).map((row: TransactionRow): string => row.amountMinor)).toEqual(['-2000']);
        const month: string = monthOfToday();
        const totals: readonly MonthlyCategoryNet[] = await harness.inCompany(account.company.id, async () =>
            harness.app.get(TransactionAggregatesService, { strict: false }).monthlyNetByCategory({ fromMonth: month, toMonth: month })
        );
        expect(totals.reduce((sum: number, entry: MonthlyCategoryNet): number => sum + entry.outflowMinor, 0)).toBe(-2000);
    });
    describe('por áudio (transcrição mock)', () => {
        it('o áudio "gastei 80 reais no mercado" vira a mesma proposta, e o "sim" falado lança na conta Dinheiro', async () => {
            const phone: string = '5511999993101';
            const account: Account = await linked('expense-voice', phone);
            proposeCall({ amount: 80, description: 'mercado' });

            await speak(phone, 'gastei 80 reais no mercado');

            expect(bodiesTo(phone).at(-1)).toBe('Lançar R$ 80,00 em Mercado (Mercado), hoje, na conta Dinheiro?');
            expect(await transactionsOf(account)).toEqual([]);

            await speak(phone, 'sim');

            expect(bodiesTo(phone)).toContain('Lançado: R$ 80,00 em Mercado, hoje.');
            const rows: TransactionRow[] = await transactionsOf(account);
            expect(rows).toMatchObject([{ source: 'manual', amountMinor: '-8000', description: 'Mercado' }]);
            const voice = await harness.pg.query<{ kind: string; body: string }>(
                'SELECT "kind","body" FROM "WhatsAppMessages" WHERE "companyId" = $1 AND "kind" = \'audio\' ORDER BY "createdAt"',
                [account.company.id]
            );
            expect(voice.rows).toEqual([
                { kind: 'audio', body: 'gastei 80 reais no mercado' },
                { kind: 'audio', body: 'sim' }
            ]);
        });

        it('o áudio "marca reunião com o contador sexta às 10" propõe a reunião da Agenda na próxima sexta às 10:00, com os botões', async () => {
            const phone: string = '5511999993102';
            const account: Account = await linked('expense-voice-calendar', phone);
            const start = await harness.call<{ url: string }>(account.token, 'GET', '/calendar/google/start');
            const state: string = new URL(start.body.url).searchParams.get('state') ?? '';
            const connected = await harness.callRedirect(
                `/calendar/google/callback?code=${encodeURIComponent('mock:contador@exemplo.test')}&state=${encodeURIComponent(state)}`
            );
            expect(connected.location).toContain('connected=1');
            const friday = nextFridayAtTen();
            llm.enqueue({
                text: '',
                toolUses: [{ toolUseId: 'cal-voice', name: 'calendar_create_event', input: { title: 'Contador', start: friday.local } }]
            });
            llm.enqueue('Aguardo a sua confirmação.');

            await speak(phone, 'marca reunião com o contador sexta às 10');

            const last: MockSentMessage | undefined = outbox
                .list()
                .filter((entry: MockSentMessage) => entry.to === phone)
                .at(-1);
            expect(last?.kind).toBe('interactive');
            expect(last?.body).toBe(`Criar a reunião "Contador" no Google Agenda, sex ${friday.dayMonth} às 10:00?`);
            const choices = await harness.pg.query<{ payload: { choices: { id: string; title: string }[] } }>(
                'SELECT "payload" FROM "WhatsAppMessages" WHERE "peer" = $1 AND "kind" = \'interactive\' ORDER BY "createdAt" DESC LIMIT 1',
                [phone]
            );
            expect(choices.rows[0]?.payload.choices.map((choice) => choice.title)).toEqual(['Confirmar', 'Cancelar']);
            expect(await yesButtonOf(phone)).toMatch(/^act:yes:/);
        });
    });
});
