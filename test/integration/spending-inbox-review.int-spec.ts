import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildMessage, SampleAttachment, signedReceive } from '../../scripts/inbox-message-core';
import { buildQaStatementFiles } from '../../scripts/qa-statement-fixture-core';
import { LogService } from '../../src/core/observability/log.service';
import { QueueEnvelope } from '../../src/core/queue/queue.types';
import { InboxItemReaderHandler } from '../../src/modules/spending-inbox/access/queue/inbox-item-reader.handler';
import { LOCAL_INBOX_SIGNING_SECRET } from '../../src/modules/spending-inbox/config/spending-inbox.config';
import { StatementFileIntakeService, StatementImported } from '../../src/modules/statement-import/services/statement-file-intake.service';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness, ApiResponse } from './support/allocation-harness';
import { CapturingPublisher, PublishedMessage } from './support/queue';

interface Preview {
    readonly origin: string;
    readonly transactions: number;
    readonly outflowMinor: number;
    readonly uncategorized: number | null;
    readonly alreadyImportedAt: string | null;
    readonly suggestedAccountId: string | null;
}

interface ItemBody {
    readonly id: string;
    readonly status: string;
    readonly statusReason: string | null;
    readonly senderStatus: string;
    readonly forwardingCode: string | null;
    readonly attachments: {
        readonly kind: string;
        readonly reading: { status: string; reason: string | null; preview: Preview | null } | null;
    }[];
    readonly type?: string;
}

interface ConfirmBody {
    readonly item: ItemBody;
    readonly imports: { importId: string; accountId: string; inserted: number }[];
    readonly type?: string;
}

const BANK: string = 'faturas@banco-exemplo.com.br';
const GMAIL: string = 'forwarding-noreply@google.com';
const RECEIVED: string = 'spending-inbox.item.received';
const TODAY: string = new Date().toISOString().slice(0, 10);
const FIXTURES: string = join(__dirname, '../fixtures/spending-inbox');

function ofx(): SampleAttachment {
    return { fileName: 'extrato.ofx', contentType: 'application/x-ofx', bytes: buildQaStatementFiles(TODAY).ofx };
}

function lockedPdf(): SampleAttachment {
    return { fileName: 'fatura.pdf', contentType: 'application/pdf', bytes: readFileSync(join(FIXTURES, 'fatura-com-senha.pdf')) };
}

describe('spending inbox review', () => {
    let harness: AllocationHarness;
    let publisher: CapturingPublisher;
    let origin: string;
    const logged: string[] = [];

    beforeAll(async () => {
        publisher = new CapturingPublisher();
        harness = await AllocationHarness.start('spending_inbox_review', publisher);
        const address = (harness.app.getHttpServer() as { address(): { port: number } }).address();
        origin = `http://127.0.0.1:${String(address.port)}`;
        const logs: LogService = harness.app.get(LogService, { strict: false });
        for (const level of ['info', 'warn', 'error', 'debug'] as const) {
            const keep = logs[level].bind(logs);
            vi.spyOn(logs, level).mockImplementation((entry) => {
                logged.push(JSON.stringify(entry));
                keep(entry);
            });
        }
    });

    afterAll(async () => {
        await harness.stop();
    });

    interface Message {
        readonly from?: string;
        readonly subject?: string;
        readonly text?: string;
        readonly attachments?: SampleAttachment[];
    }

    async function receive(owner: Account, message: Message = {}): Promise<string> {
        const reply: ApiResponse<{ address: string }> = await harness.call(owner.token, 'GET', '/spending/inbox/address');
        const to: string = reply.body.address;
        const raw: Buffer = buildMessage({
            from: message.from ?? owner.user.email,
            to,
            messageId: crypto.randomUUID(),
            subject: message.subject ?? 'Extrato',
            attachments: message.attachments ?? [ofx()],
            text: message.text
        });
        const request = signedReceive(LOCAL_INBOX_SIGNING_SECRET, to, raw, new Date());
        const response: Response = await fetch(`${origin}/inbound/email`, {
            method: 'POST',
            headers: request.headers,
            body: new Uint8Array(request.body)
        });
        expect(response.status).toBe(200);
        return ((await response.json()) as { itemId: string }).itemId;
    }

    async function runReader(owner: Account, itemId: string): Promise<void> {
        const announced: PublishedMessage[] = publisher
            .ofType(RECEIVED)
            .filter((entry: PublishedMessage) => (entry.payload as { itemId: string }).itemId === itemId);
        const handler: InboxItemReaderHandler = harness.app.get(InboxItemReaderHandler, { strict: false });
        for (const message of announced) {
            const envelope: QueueEnvelope = {
                type: RECEIVED,
                requestId: 'int-test',
                companyId: owner.company.id,
                occurredAt: new Date().toISOString(),
                trace: {},
                payload: message.payload
            };
            await harness.inCompany(owner.company.id, async () => handler.handle(envelope));
        }
    }

    async function itemOf(owner: Account, itemId: string): Promise<ItemBody | undefined> {
        const reply: ApiResponse<{ items: ItemBody[] }> = await harness.call(owner.token, 'GET', '/spending/inbox/items');
        return reply.body.items.find((item: ItemBody) => item.id === itemId);
    }

    async function pending(owner: Account): Promise<number> {
        return (await harness.call<{ count: number }>(owner.token, 'GET', '/spending/inbox/items/pending-count')).body.count;
    }

    it('o OFX do e-mail de login chega pronto, é salvo pelo canal e-mail, não duplica e o desfazer funciona', async () => {
        const owner: Account = await harness.signUp('inbox_review_ofx');
        const itemId: string = await receive(owner);
        await runReader(owner, itemId);

        const ready: ItemBody | undefined = await itemOf(owner, itemId);
        expect([ready?.status, ready?.statusReason]).toEqual(['ready', null]);
        expect(ready?.attachments[0]?.reading?.preview).toMatchObject({ origin: 'file', alreadyImportedAt: null });
        expect(ready?.attachments[0]?.reading?.preview?.transactions).toBeGreaterThan(0);
        expect(typeof ready?.attachments[0]?.reading?.preview?.uncategorized).toBe('number');
        expect(await pending(owner)).toBe(1);

        const saved: ApiResponse<ConfirmBody> = await harness.call<ConfirmBody>(
            owner.token,
            'POST',
            `/spending/inbox/items/${itemId}/confirm`,
            {
                newAccountName: 'Cartão do e-mail'
            }
        );
        expect(saved.status).toBe(200);
        expect(saved.body.item.status).toBe('confirmed');
        expect(saved.body.imports).toHaveLength(1);
        const importId: string = saved.body.imports[0]?.importId ?? '';
        expect(saved.body.imports[0]?.inserted).toBeGreaterThan(0);
        const imports = await harness.pg.query('SELECT "format", "channel" FROM "TransactionImports" WHERE "id" = $1', [importId]);
        expect(imports.rows).toEqual([{ format: 'ofx', channel: 'email' }]);
        const sealed = await harness.pg.query('SELECT count(*)::int AS total FROM "InboxAttachments" WHERE "itemId" = $1', [itemId]);
        expect(sealed.rows[0]).toEqual({ total: 0 });
        expect(await pending(owner)).toBe(0);
        expect(await itemOf(owner, itemId)).toBeUndefined();

        const again: ApiResponse<ConfirmBody> = await harness.call<ConfirmBody>(
            owner.token,
            'POST',
            `/spending/inbox/items/${itemId}/confirm`,
            {
                accountId: saved.body.imports[0]?.accountId
            }
        );
        expect([again.status, again.body.type]).toEqual([409, 'inbox.item_already_confirmed']);
        const rows = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "Transactions" WHERE "importId" = $1', [
            importId
        ]);
        expect(rows.rows[0]?.total).toBe(saved.body.imports[0]?.inserted);

        const history: ApiResponse<{ data: { id: string; channel: string }[] }> = await harness.call(
            owner.token,
            'GET',
            '/spending/imports'
        );
        expect(history.body.data.find((entry: { id: string }) => entry.id === importId)?.channel).toBe('email');
        const undone: ApiResponse<{ removed: number }> = await harness.call(owner.token, 'DELETE', `/spending/imports/${importId}`);
        expect(undone.body.removed).toBe(saved.body.imports[0]?.inserted);
    });

    it('o OFX já importado por upload mostra a data da importação na prévia', async () => {
        const owner: Account = await harness.signUp('inbox_review_duplicate');
        const intake: StatementFileIntakeService = harness.app.get(StatementFileIntakeService, { strict: false });
        const bytes: Buffer = ofx().bytes;
        const uploaded: StatementImported = await harness.inCompany(owner.company.id, async () =>
            intake.commitFile(
                { buffer: bytes, originalname: 'extrato.ofx', size: bytes.length },
                { accountId: null, accountName: 'Banco' },
                'upload'
            )
        );

        const itemId: string = await receive(owner);
        await runReader(owner, itemId);

        const ready: ItemBody | undefined = await itemOf(owner, itemId);
        expect(ready?.status).toBe('ready');
        expect(ready?.attachments[0]?.reading?.preview?.alreadyImportedAt).not.toBeNull();
        expect(ready?.attachments[0]?.reading?.preview?.suggestedAccountId).toBe(uploaded.accountId);
    });

    it('o item lido antes de a conta existir passa a sugerir a conta criada depois', async () => {
        const owner: Account = await harness.signUp('inbox_review_suggestion');
        const earlier: string = await receive(owner);
        await runReader(owner, earlier);
        const before: ItemBody | undefined = await itemOf(owner, earlier);
        expect(before?.attachments[0]?.reading?.preview?.suggestedAccountId).toBeNull();

        const later: string = await receive(owner);
        await runReader(owner, later);
        const saved: ApiResponse<ConfirmBody> = await harness.call<ConfirmBody>(
            owner.token,
            'POST',
            `/spending/inbox/items/${later}/confirm`,
            { newAccountName: 'Nubank' }
        );
        await harness.call(owner.token, 'DELETE', `/spending/imports/${saved.body.imports[0]?.importId ?? ''}`);

        const after: ItemBody | undefined = await itemOf(owner, earlier);
        expect(after?.attachments[0]?.reading?.preview?.suggestedAccountId).toBe(saved.body.imports[0]?.accountId);
    });

    it('com corrente e cartão do mesmo banco, sugere o cartão para a fatura e não sugere nada sem o tipo guardado', async () => {
        const owner: Account = await harness.signUp('inbox_review_mixed_kinds');
        const checkingId: string = crypto.randomUUID();
        const cardId: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "FinancialAccounts" ("id","companyId","kind","name","institutionName","numberLast4","currency","isSample")
             VALUES ($1,$2,'checking','Nubank Conta','Nubank',NULL,'BRL',false),
                    ($3,$2,'credit_card','Nubank Cartão','Nubank','4321','BRL',false)`,
            [checkingId, owner.company.id, cardId]
        );
        const cardCsvAttachment: SampleAttachment = {
            fileName: 'fatura.csv',
            contentType: 'text/csv',
            bytes: Buffer.from(`date,title,amount\n${TODAY},Uber,32.50\n`, 'utf-8')
        };
        const itemId: string = await receive(owner, { attachments: [cardCsvAttachment] });
        await runReader(owner, itemId);

        const ready: ItemBody | undefined = await itemOf(owner, itemId);
        expect(ready?.attachments[0]?.reading?.preview?.suggestedAccountId).toBe(cardId);

        await harness.pg.query(`UPDATE "InboxAttachments" SET "reading" = "reading" - 'accountKind' WHERE "itemId" = $1`, [itemId]);
        const legacy: ItemBody | undefined = await itemOf(owner, itemId);
        expect(legacy?.attachments[0]?.reading?.preview?.suggestedAccountId).toBeNull();
    });

    it('conta antiga gravada como other volta a ser sugerida na caixa de entrada quando é a única do banco que combina', async () => {
        const owner: Account = await harness.signUp('inbox_review_legacy_other');
        const legacyId: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "FinancialAccounts" ("id","companyId","kind","name","institutionName","numberLast4","currency","isSample")
             VALUES ($1,$2,'other','Cartão antigo','Nubank','4321','BRL',false)`,
            [legacyId, owner.company.id]
        );
        const itemId: string = await receive(owner);
        await runReader(owner, itemId);

        const ready: ItemBody | undefined = await itemOf(owner, itemId);
        expect(ready?.attachments[0]?.reading?.preview?.suggestedAccountId).toBe(legacyId);
    });

    it('o remetente novo não é lido até ser aceito; aceitar lê o item e o próximo já chega pronto', async () => {
        const owner: Account = await harness.signUp('inbox_review_sender');
        const first: string = await receive(owner, { from: BANK });
        await runReader(owner, first);

        const waiting: ItemBody | undefined = await itemOf(owner, first);
        expect([waiting?.status, waiting?.attachments[0]?.reading]).toEqual(['new_sender', null]);
        expect(await pending(owner)).toBe(1);
        const read: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', `/spending/inbox/items/${first}/read`);
        expect([read.status, read.body.type]).toEqual([409, 'inbox.sender_not_accepted']);

        const accepted: ApiResponse<ItemBody> = await harness.call<ItemBody>(
            owner.token,
            'POST',
            `/spending/inbox/items/${first}/accept-sender`
        );
        expect([accepted.status, accepted.body.status, accepted.body.senderStatus]).toEqual([200, 'received', 'known']);
        const announced: PublishedMessage | undefined = publisher
            .ofType(RECEIVED)
            .find((entry: PublishedMessage) => entry.options?.jobId?.startsWith(`spending-inbox-item-accepted-${first}-`) === true);
        expect(announced).toBeDefined();
        await runReader(owner, first);
        expect((await itemOf(owner, first))?.status).toBe('ready');

        const senders: ApiResponse<{ senders: { id: string; email: string }[] }> = await harness.call(
            owner.token,
            'GET',
            '/spending/inbox/senders'
        );
        expect(senders.body.senders.map((sender: { email: string }) => sender.email)).toEqual([BANK]);

        const next: string = await receive(owner, { from: BANK });
        await runReader(owner, next);
        expect((await itemOf(owner, next))?.status).toBe('ready');

        const removed: ApiResponse<null> = await harness.call(
            owner.token,
            'DELETE',
            `/spending/inbox/senders/${senders.body.senders[0]?.id ?? ''}`
        );
        expect(removed.status).toBe(204);
        const later: string = await receive(owner, { from: BANK });
        expect((await itemOf(owner, later))?.status).toBe('new_sender');
        expect((await harness.call(owner.token, 'DELETE', `/spending/inbox/senders/${crypto.randomUUID()}`)).status).toBe(404);
    });

    it('a confirmação de encaminhamento do Gmail vira item com o código, sem link e sem leitura', async () => {
        const owner: Account = await harness.signUp('inbox_review_gmail');
        const itemId: string = await receive(owner, {
            from: GMAIL,
            subject: '(#740123456) Gmail Forwarding Confirmation - Receive Mail from pessoa@example.com',
            text: 'Confirmation code: 740123456\nhttps://mail-settings.google.com/mail/vf-exemplo-nao-siga',
            attachments: []
        });
        await runReader(owner, itemId);

        const item: ItemBody | undefined = await itemOf(owner, itemId);
        expect([item?.status, item?.forwardingCode]).toEqual(['forwarding_confirmation', '740123456']);
        expect(JSON.stringify(item)).not.toContain('https://');
        expect(await pending(owner)).toBe(1);
        const accept: ApiResponse<ItemBody> = await harness.call<ItemBody>(
            owner.token,
            'POST',
            `/spending/inbox/items/${itemId}/accept-sender`
        );
        expect([accept.status, accept.body.type]).toEqual([409, 'inbox.sender_not_acceptable']);

        expect((await harness.call(owner.token, 'DELETE', `/spending/inbox/items/${itemId}`)).status).toBe(204);
        expect(await itemOf(owner, itemId)).toBeUndefined();
        expect(await pending(owner)).toBe(0);
    });

    it('o PDF com senha fica ilegível com o motivo, nada vai ao modelo e nada é gravado', async () => {
        const owner: Account = await harness.signUp('inbox_review_password');
        const itemId: string = await receive(owner, { attachments: [lockedPdf()] });
        await runReader(owner, itemId);

        const item: ItemBody | undefined = await itemOf(owner, itemId);
        expect([item?.status, item?.statusReason, item?.attachments[0]?.reading?.reason]).toEqual([
            'unreadable',
            'password_protected',
            'password_protected'
        ]);
        const confirm: ApiResponse<ConfirmBody> = await harness.call<ConfirmBody>(
            owner.token,
            'POST',
            `/spending/inbox/items/${itemId}/confirm`,
            {
                newAccountName: 'Cartão'
            }
        );
        expect([confirm.status, confirm.body.type]).toEqual([409, 'inbox.item_not_ready']);
        const read: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', `/spending/inbox/items/${itemId}/read`);
        expect([read.status, read.body.type]).toEqual([422, 'inbox.nothing_to_read']);
        const usage = await harness.pg.query('SELECT count(*)::int AS total FROM "PaidUsageEntries" WHERE "companyId" = $1', [
            owner.company.id
        ]);
        expect(usage.rows[0]).toEqual({ total: 0 });
        const imports = await harness.pg.query('SELECT count(*)::int AS total FROM "TransactionImports" WHERE "companyId" = $1', [
            owner.company.id
        ]);
        expect(imports.rows[0]).toEqual({ total: 0 });
    });

    it('o papel Leitura vê a lista e a contagem, mas recebe 403 nas ações', async () => {
        const owner: Account = await harness.signUp('inbox_review_viewer');
        const viewer: Account = await asRole(harness, owner, 'viewer');
        const itemId: string = await receive(owner, { from: BANK });

        expect((await harness.call(viewer.token, 'GET', '/spending/inbox/items')).status).toBe(200);
        expect((await harness.call(viewer.token, 'GET', '/spending/inbox/items/pending-count')).status).toBe(200);
        expect((await harness.call(viewer.token, 'GET', '/spending/inbox/senders')).status).toBe(200);
        expect((await harness.call(viewer.token, 'POST', `/spending/inbox/items/${itemId}/confirm`, { newAccountName: 'X' })).status).toBe(
            403
        );
        expect((await harness.call(viewer.token, 'POST', `/spending/inbox/items/${itemId}/accept-sender`)).status).toBe(403);
        expect((await harness.call(viewer.token, 'DELETE', `/spending/inbox/items/${itemId}`)).status).toBe(403);
        expect((await harness.call(viewer.token, 'DELETE', `/spending/inbox/senders/${crypto.randomUUID()}`)).status).toBe(403);
        expect((await itemOf(owner, itemId))?.status).toBe('new_sender');
    });

    it('o confirm pede exatamente uma conta', async () => {
        const owner: Account = await harness.signUp('inbox_review_body');
        const path: string = `/spending/inbox/items/${crypto.randomUUID()}/confirm`;
        expect((await harness.call(owner.token, 'POST', path, {})).status).toBe(400);
        expect((await harness.call(owner.token, 'POST', path, { accountId: crypto.randomUUID(), newAccountName: 'X' })).status).toBe(400);
        expect((await harness.call(owner.token, 'POST', path, { newAccountName: 'X' })).status).toBe(404);
    });

    it('os logs não levam o remetente nem o código de confirmação', () => {
        const text: string = logged.join('\n');
        expect(text).not.toContain(BANK);
        expect(text).not.toContain('740123456');
    });
});
