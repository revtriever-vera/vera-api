import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildMessage, SampleAttachment, signedReceive } from '../../scripts/inbox-message-core';
import { LlmDriverCall } from '../../src/core/llm/drivers/llm-driver';
import { MockLlmDriver } from '../../src/core/llm/drivers/mock-llm.driver';
import { LogService } from '../../src/core/observability/log.service';
import { AI_NOTICE_VERSION } from '../../src/modules/ai-assistant/domain/ai-notice';
import { AiConsentService } from '../../src/modules/ai-assistant/services/ai-consent.service';
import { QueueEnvelope } from '../../src/core/queue/queue.types';
import { InboxItemReaderHandler } from '../../src/modules/spending-inbox/access/queue/inbox-item-reader.handler';
import { LOCAL_INBOX_SIGNING_SECRET } from '../../src/modules/spending-inbox/config/spending-inbox.config';
import { StatementFileIntakeService, StatementImported } from '../../src/modules/statement-import/services/statement-file-intake.service';
import { asRole } from '../support/as-role';
import { allowModel, setNewVera } from './support/ai-consent';
import { Account, AllocationHarness, ApiResponse } from './support/allocation-harness';
import { CapturingPublisher, PublishedMessage } from './support/queue';

interface Preview {
    readonly origin: string;
    readonly transactions: number;
    readonly inflowMinor: number;
    readonly outflowMinor: number;
    readonly institution: string | null;
}

interface ItemBody {
    readonly id: string;
    readonly status: string;
    readonly statusReason: string | null;
    readonly attachments: {
        readonly kind: string;
        readonly reading: { status: string; reason: string | null; preview: Preview | null } | null;
    }[];
    readonly type?: string;
}

const HOLDER: string = 'TITULAR SENTINELA EMAIL QZ';
const MERCHANT: string = 'PADARIA SENTINELA EMAIL';
const BANK: string = 'faturas@banco-exemplo.com.br';
const RECEIVED: string = 'spending-inbox.item.received';

const READ_TRANSACTIONS: unknown[] = [
    { date: '2026-10-01', description: 'SALARIO EMPRESA EXEMPLO', amountMinor: 500000 },
    { date: '2026-10-03', description: MERCHANT, amountMinor: -1290 },
    { date: '2026-10-05', description: 'PIX ENVIADO FULANA', amountMinor: -15000 }
];

function modelAnswer(): string {
    return JSON.stringify({ currency: 'BRL', institution: 'Banco Exemplo', accountLast4: null, transactions: READ_TRANSACTIONS });
}

async function invoicePdf(marker: string): Promise<Buffer> {
    const document: PDFDocument = await PDFDocument.create();
    const font = await document.embedFont(StandardFonts.Helvetica);
    const page = document.addPage([595, 842]);
    const lines: string[] = [`BANCO EXEMPLO - FATURA ${marker}`, `Cliente: ${HOLDER}`, `03/10/2026 ${MERCHANT} -12,90`];
    lines.forEach((line: string, row: number): void => {
        page.drawText(line, { x: 20, y: 800 - row * 14, size: 10, font });
    });
    return Buffer.from(await document.save());
}

describe('spending inbox read by the model', () => {
    let harness: AllocationHarness;
    let publisher: CapturingPublisher;
    let origin: string;
    let mock: MockLlmDriver;
    let sent: LlmDriverCall[];
    const logged: string[] = [];

    beforeAll(async () => {
        publisher = new CapturingPublisher();
        harness = await AllocationHarness.start('spending_inbox_model', publisher);
        const address = (harness.app.getHttpServer() as { address(): { port: number } }).address();
        origin = `http://127.0.0.1:${String(address.port)}`;
        mock = harness.app.get(MockLlmDriver, { strict: false });
        sent = [];
        const original = mock.generate.bind(mock);
        vi.spyOn(mock, 'generate').mockImplementation(async (call: LlmDriverCall) => {
            sent.push(call);
            return original(call);
        });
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

    async function receive(owner: Account, attachments: SampleAttachment[], from: string = owner.user.email): Promise<string> {
        const reply: ApiResponse<{ address: string }> = await harness.call(owner.token, 'GET', '/spending/inbox/address');
        const to: string = reply.body.address;
        const raw: Buffer = buildMessage({ from, to, messageId: crypto.randomUUID(), subject: 'Fatura', attachments });
        const request = signedReceive(LOCAL_INBOX_SIGNING_SECRET, to, raw, new Date());
        const response: Response = await fetch(`${origin}/inbound/email`, {
            method: 'POST',
            headers: request.headers,
            body: new Uint8Array(request.body)
        });
        const body = (await response.json()) as { itemId: string };
        expect(response.status).toBe(200);
        return body.itemId;
    }

    async function arrive(owner: Account, itemId: string): Promise<void> {
        const announced: PublishedMessage | undefined = publisher
            .ofType(RECEIVED)
            .find((entry: PublishedMessage) => (entry.payload as { itemId: string }).itemId === itemId);
        expect(announced?.options?.jobId).toBe(`spending-inbox-item-received-${itemId}`);
        const handler: InboxItemReaderHandler = harness.app.get(InboxItemReaderHandler, { strict: false });
        const envelope: QueueEnvelope = {
            type: RECEIVED,
            requestId: 'int-test',
            companyId: owner.company.id,
            occurredAt: new Date().toISOString(),
            trace: {},
            payload: announced?.payload
        };
        await harness.inCompany(owner.company.id, async () => handler.handle(envelope));
    }

    async function itemOf(owner: Account, itemId: string): Promise<ItemBody> {
        const reply: ApiResponse<{ items: ItemBody[] }> = await harness.call(owner.token, 'GET', '/spending/inbox/items');
        const found: ItemBody | undefined = reply.body.items.find((item: ItemBody) => item.id === itemId);
        if (found === undefined) {
            throw new Error('item not listed');
        }
        return found;
    }

    async function grantConsent(owner: Account): Promise<void> {
        await harness.pg.query(
            `INSERT INTO "AiConsents" ("id","companyId","grantedAt","noticeVersion","source") VALUES ($1,$2,now(),$3,'summary_card')`,
            [crypto.randomUUID(), owner.company.id, AI_NOTICE_VERSION]
        );
    }

    function pdf(bytes: Buffer): SampleAttachment {
        return { fileName: 'fatura.pdf', contentType: 'application/pdf', bytes };
    }

    it('a leitura dos PDFs e das imagens não tem mais ajuste: o endpoint saiu, um "desligado" antigo é ignorado e o Leitor não lê', async () => {
        const owner: Account = await harness.signUp('inbox_model_settings');
        const viewer: Account = await asRole(harness, owner, 'viewer');

        expect((await harness.call(owner.token, 'GET', '/spending/inbox/settings')).status).toBe(404);
        expect((await harness.call(owner.token, 'PATCH', '/spending/inbox/settings', { readAttachmentsWithModel: false })).status).toBe(
            404
        );
        expect((await harness.call(viewer.token, 'POST', `/spending/inbox/items/${crypto.randomUUID()}/read`)).status).toBe(403);

        await harness.pg.query(`INSERT INTO "InboxSettings" ("id","companyId","readAttachmentsWithModel") VALUES ($1,$2,false)`, [
            crypto.randomUUID(),
            owner.company.id
        ]);
        await grantConsent(owner);
        const itemId: string = await receive(owner, [pdf(await invoicePdf('L'))]);
        mock.enqueue(modelAnswer());

        await arrive(owner, itemId);

        expect((await itemOf(owner, itemId)).status).toBe('ready');
    });

    it('sem ligar nada, o PDF chega pronto, o custo entra na cota como statement_extract e o confirm grava como lido pelo modelo', async () => {
        const owner: Account = await harness.signUp('inbox_model_on');
        await grantConsent(owner);
        const itemId: string = await receive(owner, [pdf(await invoicePdf('A'))]);
        mock.enqueue(modelAnswer());

        await arrive(owner, itemId);

        const item: ItemBody = await itemOf(owner, itemId);
        expect([item.status, item.statusReason]).toEqual(['ready', null]);
        expect(item.attachments[0]?.reading).toMatchObject({
            status: 'ready',
            preview: { origin: 'model', transactions: 3, inflowMinor: 500000, outflowMinor: 16290, institution: 'Banco Exemplo' }
        });
        const usage = await harness.pg.query('SELECT "task" FROM "PaidUsageEntries" WHERE "companyId" = $1 AND "outcome" = $2', [
            owner.company.id,
            'answered'
        ]);
        expect(usage.rows).toEqual([{ task: 'statement_extract' }]);
        const stored = await harness.pg.query<{ previewId: string; same: boolean }>(
            `SELECT a."modelPreviewId" AS "previewId", p."expiresAt" = i."expiresAt" AS same
             FROM "InboxAttachments" a JOIN "InboxItems" i ON i."id" = a."itemId"
             JOIN "StatementImportPreviews" p ON p."id" = a."modelPreviewId" WHERE a."itemId" = $1`,
            [itemId]
        );
        expect(stored.rows[0]?.same).toBe(true);

        const intake: StatementFileIntakeService = harness.app.get(StatementFileIntakeService, { strict: false });
        const saved: StatementImported = await harness.inCompany(owner.company.id, async () =>
            intake.commitReading(stored.rows[0]?.previewId ?? '', { accountId: null, accountName: 'Banco Exemplo' }, 'email')
        );
        expect(saved.inserted).toBe(3);
        const imports = await harness.pg.query('SELECT "format" FROM "TransactionImports" WHERE "id" = $1', [saved.importId]);
        expect(imports.rows).toEqual([{ format: 'model' }]);
    });

    it('sem a permissão de envio ao modelo, nada vai ao modelo; "ler agora" segue pedindo o consentimento e, com ele, lê só este', async () => {
        const owner: Account = await harness.signUp('inbox_model_off');
        const itemId: string = await receive(owner, [pdf(await invoicePdf('B'))]);
        const before: number = sent.length;

        await arrive(owner, itemId);

        expect(sent).toHaveLength(before);
        const waiting: ItemBody = await itemOf(owner, itemId);
        expect([waiting.status, waiting.statusReason, waiting.attachments[0]?.reading]).toEqual([
            'needs_permission',
            'ai_consent_missing',
            null
        ]);

        const refused: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', `/spending/inbox/items/${itemId}/read`);
        expect([refused.status, refused.body.status, refused.body.statusReason]).toEqual([200, 'needs_permission', 'ai_consent_missing']);
        expect(sent).toHaveLength(before);

        await grantConsent(owner);
        mock.enqueue(modelAnswer());
        const read: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', `/spending/inbox/items/${itemId}/read`);
        expect([read.status, read.body.status]).toEqual([200, 'ready']);
        expect(sent).toHaveLength(before + 1);
        const again: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', `/spending/inbox/items/${itemId}/read`);
        expect(again.body.status).toBe('ready');
        expect(sent).toHaveLength(before + 1);
    });

    it('revogar após a checagem inicial deixa o item aguardando permissão na chegada e na leitura manual', async () => {
        const owner: Account = await harness.signUp('inbox_model_revoked');
        await setNewVera(harness, owner, true);
        const itemId: string = await receive(owner, [pdf(await invoicePdf('R'))]);
        const before: number = sent.length;
        const consent: AiConsentService = harness.app.get(AiConsentService, { strict: false });
        const granted = vi.spyOn(consent, 'isGranted').mockResolvedValueOnce(true).mockResolvedValue(false);
        try {
            await arrive(owner, itemId);
            const waiting = { status: 'needs_permission', statusReason: 'ai_consent_missing' };
            expect(await itemOf(owner, itemId)).toMatchObject(waiting);
            expect(granted).toHaveBeenCalledTimes(2);
            granted.mockResolvedValueOnce(true);
            const read: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', `/spending/inbox/items/${itemId}/read`);
            expect(read).toMatchObject({ status: 200, body: waiting });
            expect(granted).toHaveBeenCalledTimes(4);
            expect(sent).toHaveLength(before);
        } finally {
            granted.mockRestore();
        }
    });

    it('na tela nova o anexo recebido com a versão antiga espera pelo aceite da versão 2', async () => {
        const owner: Account = await harness.signUp('inbox_unified');
        await grantConsent(owner);
        await setNewVera(harness, owner, true);
        const itemId: string = await receive(owner, [pdf(await invoicePdf('U'))]);
        const before: number = sent.length;
        await arrive(owner, itemId);

        expect(await itemOf(owner, itemId)).toMatchObject({ status: 'needs_permission', statusReason: 'ai_consent_missing' });
        expect(sent).toHaveLength(before);
        await allowModel(harness, owner);
        mock.enqueue(modelAnswer());
        const read: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', `/spending/inbox/items/${itemId}/read`);
        expect([read.status, read.body.status]).toEqual([200, 'ready']);
        expect(sent).toHaveLength(before + 1);
    });

    it('com a cota estourada, nada vai ao modelo, o item fica no limite e "ler agora" responde 429', async () => {
        const owner: Account = await harness.signUp('inbox_model_cap');
        await harness.pg.query(
            `INSERT INTO "PaidUsageEntries" ("id","companyId","period","feature","task","referenceId","costMicros","outcome")
             VALUES ($1,$2,to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM'),'ai','summary_month','seed',100000000,'answered')`,
            [crypto.randomUUID(), owner.company.id]
        );
        await grantConsent(owner);
        const itemId: string = await receive(owner, [pdf(await invoicePdf('D'))]);
        const before: number = sent.length;

        await arrive(owner, itemId);

        expect(sent).toHaveLength(before);
        const capped: ItemBody = await itemOf(owner, itemId);
        expect([capped.status, capped.statusReason]).toEqual(['cap_reached', 'monthly_cap']);
        const read: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', `/spending/inbox/items/${itemId}/read`);
        expect([read.status, read.body.type]).toEqual([429, 'usage.cap_reached']);
        expect(sent).toHaveLength(before);
        expect((await itemOf(owner, itemId)).status).toBe('cap_reached');
    });

    it('um PDF ilegível fica ilegível com o motivo, e o remetente novo não é lido', async () => {
        const owner: Account = await harness.signUp('inbox_model_unreadable');
        await grantConsent(owner);
        const broken: string = await receive(owner, [pdf(Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'latin1'))]);
        const fromBank: string = await receive(owner, [pdf(await invoicePdf('E'))], BANK);
        const before: number = sent.length;

        await arrive(owner, broken);
        await arrive(owner, fromBank);

        expect(sent).toHaveLength(before);
        const unreadable: ItemBody = await itemOf(owner, broken);
        expect([unreadable.status, unreadable.statusReason, unreadable.attachments[0]?.reading?.status]).toEqual([
            'unreadable',
            'unreadable',
            'unreadable'
        ]);
        expect((await itemOf(owner, fromBank)).status).toBe('new_sender');
        const read: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', `/spending/inbox/items/${fromBank}/read`);
        expect([read.status, read.body.type]).toEqual([409, 'inbox.sender_not_accepted']);
    });

    it('os logs não levam descrição de transação, nome da pessoa nem remetente', () => {
        const text: string = logged.join('\n');
        expect(text).not.toContain(MERCHANT);
        expect(text).not.toContain(HOLDER);
        expect(text).not.toContain(BANK);
    });
});
