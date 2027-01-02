import { readFileSync } from 'node:fs';
import { AddressInfo, Server } from 'node:net';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { MockLlmDriver } from '../../../src/core/llm/drivers/mock-llm.driver';
import {
    BANK_CONNECT_UNAVAILABLE_TEXT,
    SPEND_PATH_TEXT_WITHOUT_BANK
} from '../../../src/modules/onboarding/domain/script/spending/spending-steps';
import { DateUtil } from '../../../src/shared/utils/date.util';
import { monthEndOf, monthOfDate, shiftMonth } from '../../../src/shared/utils/month.util';
import { ofxInClosedMonth } from '../../support/statement-fixtures';
import { allowModel, setNewVera } from '../support/ai-consent';
import { Account, AllocationHarness } from '../support/allocation-harness';

interface Chip {
    readonly id: string;
    readonly label: string;
    readonly action: Record<string, unknown>;
}

interface Message {
    readonly role: string;
    readonly text: string;
    readonly payload?: { readonly chips?: Chip[]; readonly card?: Record<string, unknown>; readonly open: boolean };
}

interface Conversation {
    readonly status: string;
    readonly step: string;
    readonly modules: { readonly portfolio: boolean; readonly spending: boolean };
    readonly pending: { readonly key: string; readonly label: string }[];
    readonly messages: Message[];
}

interface Reply<T> {
    readonly status: number;
    readonly body: T;
}

const ACTIONS: string = '/onboarding/conversation/actions';
const OFX_NAME: string = 'itau-conta-1.02.ofx';
const OFX_FILE: Buffer = ofxInClosedMonth(OFX_NAME);
const OFX_TRANSACTIONS: number = 4;
const B3_NEGOTIATION_FIXTURE: string = join(
    __dirname,
    '..',
    '..',
    'fixtures',
    'investment-import',
    'generated',
    'b3',
    'b3-negociacao.xlsx'
);
const CLOSED_MONTH: string = shiftMonth(monthOfDate(DateUtil.todayInBrazil()), -1);
const CLOSED_MONTH_BR: string = `${CLOSED_MONTH.slice(5, 7)}/${CLOSED_MONTH.slice(0, 4)}`;
const CLOSED_END_DAY: string = monthEndOf(CLOSED_MONTH).slice(8, 10);

const READ_TRANSACTIONS: unknown[] = [
    { date: `${CLOSED_MONTH}-01`, description: 'SALARIO EMPRESA EXEMPLO', amountMinor: 500000 },
    { date: `${CLOSED_MONTH}-03`, description: 'PADARIA EXEMPLO', amountMinor: -1290 },
    { date: `${CLOSED_MONTH}-05`, description: 'PIX ENVIADO FULANA', amountMinor: -15000 }
];

async function statementPdf(marker: string): Promise<Buffer> {
    const document: PDFDocument = await PDFDocument.create();
    const font = await document.embedFont(StandardFonts.Helvetica);
    const page = document.addPage([595, 842]);
    const lines: string[] = [
        `BANCO EXEMPLO - EXTRATO ${marker}`,
        `Periodo: 01/${CLOSED_MONTH_BR} a ${CLOSED_END_DAY}/${CLOSED_MONTH_BR}`,
        `01/${CLOSED_MONTH_BR} SALARIO EMPRESA EXEMPLO 5.000,00`,
        `03/${CLOSED_MONTH_BR} PADARIA EXEMPLO -12,90`,
        `05/${CLOSED_MONTH_BR} PIX ENVIADO FULANA -150,00`
    ];
    lines.forEach((line: string, row: number): void => {
        page.drawText(line, { x: 20, y: 800 - row * 14, size: 10, font });
    });
    return Buffer.from(await document.save());
}

function modelAnswer(transactions: unknown[], institution: string | null = 'Banco Exemplo'): string {
    return JSON.stringify({ currency: 'BRL', institution, accountLast4: null, transactions });
}

function last(conversation: Conversation): Message | undefined {
    return conversation.messages.at(-1);
}

describe('conversa do onboarding: etapas de gastos', () => {
    let harness: AllocationHarness;
    let origin: string;
    let llm: MockLlmDriver;
    let generate: MockInstance;

    beforeAll(async () => {
        harness = await AllocationHarness.start('onboarding_spending');
        origin = `http://127.0.0.1:${String(((harness.app.getHttpServer() as Server).address() as AddressInfo).port)}`;
        llm = harness.app.get(MockLlmDriver, { strict: false });
        generate = vi.spyOn(llm, 'generate');
    });

    beforeEach(() => {
        generate.mockClear();
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        await harness.stop();
    });

    async function act(account: Account, body: Record<string, unknown>): Promise<Conversation> {
        const response = await harness.call<Conversation>(account.token, 'POST', ACTIONS, body);
        expect(response.status).toBe(200);
        return response.body;
    }

    async function upload(account: Account, file: Buffer, name: string, fields: Record<string, string> = {}): Promise<Reply<Conversation>> {
        const form: FormData = new FormData();
        for (const [key, value] of Object.entries(fields)) {
            form.append(key, value);
        }
        form.append('file', new Blob([new Uint8Array(file)]), name);
        const response: Response = await fetch(`${origin}/onboarding/conversation/files`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${account.token}` }
        });
        return { status: response.status, body: (await response.json()) as Conversation };
    }

    async function send(account: Account, file: Buffer, name: string, fields: Record<string, string> = {}): Promise<Conversation> {
        const reply: Reply<Conversation> = await upload(account, file, name, fields);
        expect(reply.status).toBe(200);
        return reply.body;
    }

    async function count(table: string, account: Account): Promise<number> {
        const rows = await harness.pg.query(`SELECT 1 FROM "${table}" WHERE "companyId" = $1`, [account.company.id]);
        return rows.rowCount ?? 0;
    }

    async function accountNames(account: Account): Promise<string[]> {
        const rows = await harness.pg.query<{ name: string }>(
            'SELECT "name" FROM "FinancialAccounts" WHERE "companyId" = $1 AND "deletedAt" IS NULL ORDER BY "name"',
            [account.company.id]
        );
        return rows.rows.map((row: { name: string }): string => row.name);
    }

    async function uncategorizedOutgoing(account: Account): Promise<number> {
        const rows = await harness.pg.query(
            'SELECT 1 FROM "Transactions" WHERE "companyId" = $1 AND "categoryId" IS NULL AND "amountMinor" < 0 AND "deletedAt" IS NULL',
            [account.company.id]
        );
        return rows.rowCount ?? 0;
    }

    async function savingsGoalBps(account: Account): Promise<number | null> {
        const rows = await harness.pg.query<{ savingsGoalBps: number }>(
            'SELECT "savingsGoalBps" FROM "SpendingSettings" WHERE "companyId" = $1',
            [account.company.id]
        );
        return rows.rows[0]?.savingsGoalBps ?? null;
    }

    async function toStatement(account: Account, bank: string): Promise<Conversation> {
        await act(account, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        await act(account, { type: 'SPEND_PATH', path: 'statement' });
        return act(account, { type: 'PICK_BANK', bank });
    }

    it('Só gastos: o OFX real é lido direto pela importação de extrato, numa conta com o nome do banco, e a meta grava savingsGoalBps', async () => {
        const owner: Account = await harness.signUp('spending_ofx');
        const asked: Conversation = await toStatement(owner, 'itau');
        expect(last(asked)?.payload?.card).toMatchObject({ type: 'upload', guide: { key: 'itau', checked: false } });

        const read: Conversation = await send(owner, OFX_FILE, OFX_NAME);

        const period = await harness.pg.query<{ start: string; end: string }>(
            `SELECT to_char("periodStart", 'DD/MM/YYYY') AS "start", to_char("periodEnd", 'DD/MM/YYYY') AS "end" FROM "TransactionImports" WHERE "companyId" = $1`,
            [owner.company.id]
        );
        const span: { start: string; end: string } | undefined = period.rows[0];
        expect(read.messages.at(-2)?.text.split('\n\n')[0]).toBe(
            `Li ${String(OFX_TRANSACTIONS)} transações de ${span?.start ?? ''} a ${span?.end ?? ''} e salvei em Itaú.`
        );
        expect(await count('Transactions', owner)).toBe(OFX_TRANSACTIONS);
        expect(await accountNames(owner)).toEqual(['Itaú']);
        const imports = await harness.pg.query<{ format: string; inserted: number }>(
            'SELECT "format", "inserted" FROM "TransactionImports" WHERE "companyId" = $1',
            [owner.company.id]
        );
        expect(imports.rows).toEqual([{ format: 'ofx', inserted: OFX_TRANSACTIONS }]);
        const uncategorized: number = await uncategorizedOutgoing(owner);
        expect(uncategorized).toBeGreaterThan(0);
        expect(read.messages.at(-2)?.text).toContain(`${String(uncategorized)} ${uncategorized === 1 ? 'ficou' : 'ficaram'} sem categoria`);
        expect(last(read)?.text).toMatch(/^Para seus investimentos pagarem seus gastos de R\$ [\d.]+ por mês, o alvo é R\$ [\d.]+\./);
        expect(last(read)?.payload?.chips?.length).toBeGreaterThan(0);
        const later: Conversation = await act(owner, { type: 'REVIEW_UNCATEGORIZED', now: false });
        expect(later.pending.map((item: { key: string }): string => item.key)).toEqual(['spending.uncategorized']);

        const done: Conversation = await act(owner, { type: 'GOAL', goalBps: 1000 });

        expect(done.status).toBe('done');
        expect(await savingsGoalBps(owner)).toBe(1000);
        const settings = await harness.call<{ savingsGoalBps: number }>(owner.token, 'GET', '/spending/settings');
        expect(settings.body.savingsGoalBps).toBe(1000);
        expect(generate).not.toHaveBeenCalled();
    });

    it('a conta de destino segue a sugestão da prévia: com a conta do mesmo banco e final já criada, o OFX vai para ela', async () => {
        const owner: Account = await harness.signUp('spending_suggested');
        const form: FormData = new FormData();
        form.append('format', 'ofx');
        form.append('newAccountName', 'Minha conta Itaú');
        form.append('newAccountKind', 'checking');
        form.append('file', new Blob([new Uint8Array(OFX_FILE)]), OFX_NAME);
        const first: Response = await fetch(`${origin}/spending/imports`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${owner.token}` }
        });
        expect(first.status).toBe(201);
        await toStatement(owner, 'itau');

        const again: Conversation = await send(owner, OFX_FILE, OFX_NAME);

        expect(again.messages.at(-2)?.text).toBe('Li o extrato, mas essas transações já estavam aqui: nada novo foi salvo. Seguindo.');
        expect(again.step).toBe('goal');
        expect(await accountNames(owner)).toEqual(['Minha conta Itaú']);
        expect(await count('Transactions', owner)).toBe(OFX_TRANSACTIONS);
    });

    it('na tela nova o PDF usa o aceite da conta, respeita uma recusa e espera a confirmação para salvar', async () => {
        const owner: Account = await harness.signUp('spending_pdf_unified');
        await setNewVera(harness, owner, true);
        await toStatement(owner, 'nubank');
        const file: Buffer = await statementPdf('UNIFIED');

        expect((await upload(owner, file, 'extrato.pdf', { modelConsent: 'true' })).status).toBe(428);
        await allowModel(harness, owner);
        expect((await upload(owner, file, 'extrato.pdf', { modelConsent: 'false' })).status).toBe(428);
        expect(generate).not.toHaveBeenCalled();
        llm.enqueue(modelAnswer(READ_TRANSACTIONS));
        const review: Conversation = await send(owner, file, 'extrato.pdf');

        expect(generate).toHaveBeenCalledTimes(1);
        expect(last(review)?.payload?.card).toMatchObject({ type: 'review', module: 'spending', transactions: 3 });
        expect(await count('Transactions', owner)).toBe(0);
    });

    it('o PDF do extrato pede a permissão, é lido pelo MockLlmDriver e nada é gravado antes de CONFIRM_STATEMENT', async () => {
        const owner: Account = await harness.signUp('spending_pdf');
        await toStatement(owner, 'nubank');
        const file: Buffer = await statementPdf('ONB');

        const asked: Conversation = await send(owner, file, 'extrato-outubro.pdf');

        expect(last(asked)?.payload?.card).toEqual({ type: 'consent', fileName: 'extrato-outubro.pdf', resend: { modelConsent: true } });
        expect(generate).not.toHaveBeenCalled();
        expect(await count('StatementImportPreviews', owner)).toBe(0);

        llm.enqueue(modelAnswer(READ_TRANSACTIONS));
        const review: Conversation = await send(owner, file, 'extrato-outubro.pdf', { modelConsent: 'true' });

        expect(generate).toHaveBeenCalledTimes(1);
        expect(last(review)?.text.split('\n\n')[0]).toBe(
            `Foi isso que eu vi no arquivo: 3 transações de 01/${CLOSED_MONTH_BR} a 05/${CLOSED_MONTH_BR}, com R$\u00a0162,90 de saídas e R$\u00a05.000,00 de entradas. Confere antes de eu salvar nos gastos.`
        );
        expect(last(review)?.payload?.card).toMatchObject({ type: 'review', module: 'spending', transactions: 3, outflowMinor: 16290 });
        expect(await count('StatementImportPreviews', owner)).toBe(1);
        expect(await count('Transactions', owner)).toBe(0);
        expect(await count('TransactionImports', owner)).toBe(0);
        expect(await count('FinancialAccounts', owner)).toBe(0);

        const saved: Conversation = await act(owner, { type: 'CONFIRM_STATEMENT' });

        expect(
            saved.messages.some((message: Message): boolean =>
                message.text.startsWith(`Li 3 transações de 01/${CLOSED_MONTH_BR} a 05/${CLOSED_MONTH_BR} e salvei em Nubank.`)
            )
        ).toBe(true);
        expect(await count('Transactions', owner)).toBe(3);
        expect(await accountNames(owner)).toEqual(['Nubank']);
        const sources = await harness.pg.query<{ source: string }>('SELECT DISTINCT "source" FROM "Transactions" WHERE "companyId" = $1', [
            owner.company.id
        ]);
        expect(sources.rows).toEqual([{ source: 'model' }]);
        const usage = await harness.pg.query<{ task: string }>('SELECT "task" FROM "PaidUsageEntries" WHERE "companyId" = $1', [
            owner.company.id
        ]);
        expect(usage.rows).toEqual([{ task: 'statement_extract' }]);
        expect((await harness.call(owner.token, 'POST', ACTIONS, { type: 'CONFIRM_STATEMENT' })).status).toBe(409);
    });

    async function importOfx(account: Account, accountName: string): Promise<void> {
        const form: FormData = new FormData();
        form.append('format', 'ofx');
        form.append('newAccountName', accountName);
        form.append('newAccountKind', 'checking');
        form.append('file', new Blob([new Uint8Array(OFX_FILE)]), OFX_NAME);
        const response: Response = await fetch(`${origin}/spending/imports`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${account.token}` }
        });
        expect(response.status).toBe(201);
    }

    async function confirmPdf(account: Account, bank: string, institution: string | null): Promise<void> {
        await toStatement(account, bank);
        const file: Buffer = await statementPdf(bank.toUpperCase());
        await send(account, file, 'extrato.pdf');
        llm.enqueue(modelAnswer(READ_TRANSACTIONS, institution));
        await send(account, file, 'extrato.pdf', { modelConsent: 'true' });
        await act(account, { type: 'CONFIRM_STATEMENT' });
    }

    const FATURA: Buffer = Buffer.from('date,title,amount\n2026-10-03,Padaria Central,12.90\n2026-10-05,Uber Trip,32.50\n', 'utf-8');

    async function importFatura(account: Account): Promise<void> {
        const form: FormData = new FormData();
        form.append('file', new Blob([new Uint8Array(FATURA)]), 'fatura.csv');
        const headers = { authorization: `Bearer ${account.token}` };
        expect((await fetch(`${origin}/spending/imports`, { method: 'POST', body: form, headers })).status).toBe(201);
    }

    it('a fatura em PDF não repete a que já entrou em CSV', async () => {
        const owner: Account = await harness.signUp('fatura_pdf_depois_do_csv');
        await importFatura(owner);
        await toStatement(owner, 'otherbank');
        const file: Buffer = await statementPdf('FATURA');
        await send(owner, file, 'fatura.pdf');
        const rows: unknown[] = [
            { date: '2026-10-03', description: 'Padaria Central', amountMinor: -1290 },
            { date: '2026-10-05', description: 'Uber Trip', amountMinor: -3250 }
        ];
        llm.enqueue(modelAnswer(rows, 'Nubank'));
        await send(owner, file, 'fatura.pdf', { modelConsent: 'true' });
        await act(owner, { type: 'CONFIRM_STATEMENT' });
        expect(await count('Transactions', owner)).toBe(2);
    });

    it('a fatura em CSV não se repete quando existe conta other do mesmo banco', async () => {
        const owner: Account = await harness.signUp('fatura_csv_com_other');
        await importFatura(owner);
        await harness.pg.query(
            `INSERT INTO "FinancialAccounts" ("id", "companyId", "kind", "name", "institutionName", "currency")
             VALUES (gen_random_uuid(), $1, 'other', 'Nubank', 'Nubank', 'BRL')`,
            [owner.company.id]
        );
        await toStatement(owner, 'otherbank');
        await send(owner, FATURA, 'fatura.csv');
        expect(await count('Transactions', owner)).toBe(2);
    });

    it('o PDF do banco que já tem conta, sem o final da conta no arquivo, cai na conta existente desse banco', async () => {
        const owner: Account = await harness.signUp('spending_pdf_existing');
        await importOfx(owner, 'Itaú');

        await confirmPdf(owner, 'otherbank', 'Itaú Unibanco');

        expect(await accountNames(owner)).toEqual(['Itaú']);
        expect(await count('Transactions', owner)).toBe(OFX_TRANSACTIONS + READ_TRANSACTIONS.length);
    });

    it('o PDF sem conta do mesmo banco cria a conta com o nome do banco lido no arquivo', async () => {
        const owner: Account = await harness.signUp('spending_pdf_institution');

        await confirmPdf(owner, 'otherbank', 'Banco Exemplo');

        expect(await accountNames(owner)).toEqual(['Banco Exemplo']);
    });

    it('com duas contas do mesmo banco, o PDF sem o final não escolhe uma delas e cria outra', async () => {
        const owner: Account = await harness.signUp('spending_pdf_ambiguous');
        await importOfx(owner, 'Itaú');
        await harness.pg.query(
            `INSERT INTO "FinancialAccounts" ("id", "companyId", "kind", "name", "institutionName", "numberLast4", "currency")
             VALUES (gen_random_uuid(), $1, 'savings', 'Itaú', 'Itaú', '9999', 'BRL')`,
            [owner.company.id]
        );

        await confirmPdf(owner, 'otherbank', 'Itaú');

        expect(await accountNames(owner)).toEqual(['Itaú', 'Itaú', 'Itaú']);
    });

    it('"Não enviar" no PDF não chama o modelo e deixa a pendência do OFX ou CSV', async () => {
        const owner: Account = await harness.signUp('spending_denied');
        await toStatement(owner, 'itau');
        await send(owner, await statementPdf('DENY'), 'extrato.pdf');

        const denied: Conversation = await act(owner, { type: 'CONSENT', allow: false });

        expect(generate).not.toHaveBeenCalled();
        expect(denied.step).toBe('goal');
        expect(denied.pending).toEqual([{ key: 'spending.statementFormat', label: 'Gastos: mandar o extrato em OFX ou CSV' }]);
        expect(await count('StatementImportPreviews', owner)).toBe(0);
    });

    it('Fora do roteiro: o OFX com Gastos desligado oferece "Ligar Gastos e ler", e o reenvio com enableModule liga e importa', async () => {
        const owner: Account = await harness.signUp('spending_off');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });

        const offered: Conversation = await send(owner, OFX_FILE, OFX_NAME);

        expect(last(offered)?.payload?.chips?.map((chip: Chip): string => chip.label)).toEqual(['Ligar Gastos e ler', 'Agora não']);
        expect(await count('Transactions', owner)).toBe(0);

        const enabled: Conversation = await send(owner, OFX_FILE, OFX_NAME, { enableModule: 'spending' });

        expect(enabled.modules).toEqual({ portfolio: true, spending: true });
        expect(await count('Transactions', owner)).toBe(OFX_TRANSACTIONS);
        const me = await harness.call<{ modules: { spending: boolean } }>(owner.token, 'GET', '/auth/me');
        expect(me.body.modules.spending).toBe(true);
    });

    it('Gastos desligado em Configurações com o roteiro em andamento: "quero ligar gastos também" liga o módulo e oferece configurar', async () => {
        const owner: Account = await harness.signUp('spending_switched_off');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: true });
        const switched = await harness.call(owner.token, 'PATCH', '/account/modules', { spending: false });
        expect(switched.status).toBe(200);

        const asked: Conversation = await act(owner, { type: 'TEXT', text: 'quero ligar gastos também' });

        expect(last(asked)?.text).toBe('Gastos ligado. Quer configurar agora? Leva uns dois minutos.');
        expect(asked.modules).toEqual({ portfolio: true, spending: true });
        const me = await harness.call<{ modules: { spending: boolean } }>(owner.token, 'GET', '/auth/me');
        expect(me.body.modules.spending).toBe(true);
    });

    async function insertConnection(account: Account, status: string, consentExpiresAt: Date | null = null): Promise<string> {
        const id: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "BankConnections" ("id", "companyId", "provider", "externalItemId", "connectorName", "status", "consentExpiresAt")
             VALUES ($1, $2, 'malvo', $3, 'Nubank', $4, $5)`,
            [id, account.company.id, `item-${id}`, status, consentExpiresAt]
        );
        return id;
    }

    it('"Sem meta" não grava nada, e sincronização automática só avança com conexão ativa e consentimento válido', async () => {
        const owner: Account = await harness.signUp('spending_nogoal');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        const connectStep: Conversation = await act(owner, { type: 'SPEND_PATH', path: 'bank' });

        expect(connectStep.step).toBe('bankConnect');
        expect(last(connectStep)?.text).toContain('só leitura');
        expect(last(connectStep)?.text).toContain('Celcoin');
        expect(last(connectStep)?.payload?.card).toEqual({
            type: 'bankConnect',
            institutions: 'GET /spending/connections/institutions',
            start: 'POST /spending/connections',
            check: 'POST /spending/connections/:id/check'
        });

        await insertConnection(owner, 'awaiting_authorization');
        await insertConnection(owner, 'expired');
        await insertConnection(owner, 'needs_attention');
        await insertConnection(owner, 'active', new Date(Date.now() - 60_000));
        const waiting: Conversation = await act(owner, { type: 'BANK_CONNECTED' });

        expect(waiting.step).toBe('bankConnect');
        expect(last(waiting)?.payload?.card).toMatchObject({ type: 'bankConnect' });

        await insertConnection(owner, 'active', new Date(Date.now() + 86_400_000));
        const connected: Conversation = await act(owner, { type: 'BANK_CONNECTED' });

        expect(connected.step).toBe('goal');
        expect(connected.messages.at(-2)?.text).toBe('Banco conectado. Os gastos aparecem aqui assim que chegarem.');
        const done: Conversation = await act(owner, { type: 'GOAL', goalBps: null });

        expect(done.status).toBe('done');
        expect(await savingsGoalBps(owner)).toBeNull();
        expect((await harness.call(owner.token, 'POST', ACTIONS, { type: 'GOAL', goalBps: 1500 })).status).toBe(400);
    });

    it('conversa salva em passo antigo converte cartão e texto nos dois endpoints e só avança pluggyRange com conexão válida', async () => {
        const owner: Account = await harness.signUp('spending_legacy_pluggy');
        const opened: Conversation = await act(owner, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        const conversationRows = await harness.pg.query<{ id: string }>(
            'SELECT "id" FROM "AssistantConversations" WHERE "companyId" = $1 AND "kind" = $2',
            [owner.company.id, 'onboarding']
        );
        const conversationId: string = conversationRows.rows[0]?.id ?? '';
        const legacyText: string =
            'A sincronização automática funciona pelo Meu Pluggy, com a sua própria conta. É só leitura: nada sai do seu banco. O passo a passo está abaixo; quando tiver os códigos, cola no cartão.';
        const legacyPayload = {
            card: {
                type: 'credentials',
                provider: 'pluggy',
                submit: 'PUT /spending/connections/credentials',
                guide: { key: 'pluggy', title: 'Meu Pluggy', links: [{ label: 'Meu Pluggy', url: 'https://meu.pluggy.ai' }] }
            },
            chips: [
                {
                    id: 'spendPath.statement',
                    label: 'Prefiro mandar o extrato',
                    quiet: true,
                    action: { type: 'SPEND_PATH', path: 'statement' }
                }
            ]
        };
        await harness.pg.query(
            `INSERT INTO "AssistantMessages" ("id", "companyId", "conversationId", "role", "status", "text", "payload", "createdAt", "updatedAt")
             VALUES ($1, $2, $3, 'vera', 'done', $4, $5::jsonb, now() + interval '1 second', now() + interval '1 second')`,
            [crypto.randomUUID(), owner.company.id, conversationId, legacyText, JSON.stringify(legacyPayload)]
        );
        await harness.pg.query(
            `UPDATE "OnboardingStates" SET "script" = jsonb_set("script", '{step}', '"pluggySecret"') WHERE "companyId" = $1`,
            [owner.company.id]
        );

        const expectedCard = {
            type: 'bankConnect',
            institutions: 'GET /spending/connections/institutions',
            start: 'POST /spending/connections',
            check: 'POST /spending/connections/:id/check'
        };
        const read = await harness.call<Conversation>(owner.token, 'GET', '/onboarding/conversation');
        expect(read.status).toBe(200);
        expect(read.body.step).toBe('bankConnect');
        expect(last(read.body)?.payload?.card).toEqual(expectedCard);
        expect(last(read.body)?.text).toContain('só leitura');
        expect(last(read.body)?.text).toContain('Celcoin');
        expect(last(read.body)?.text.toLowerCase()).not.toContain('pluggy');

        const current = await harness.call<{ messages: Message[] }>(owner.token, 'GET', '/assistant/conversations/current');
        expect(current.status).toBe(200);
        const currentLast: Message | undefined = current.body.messages.at(-1);
        expect(currentLast?.payload?.card).toEqual(expectedCard);
        expect(currentLast?.text).toContain('só leitura');
        expect(currentLast?.text).toContain('Celcoin');
        expect(currentLast?.text.toLowerCase()).not.toContain('pluggy');
        expect(JSON.stringify(currentLast?.payload).toLowerCase()).not.toContain('pluggy');

        const storedPayload = await harness.pg.query<{ cardType: string; text: string }>(
            `SELECT "payload"->'card'->>'type' AS "cardType", "text" FROM "AssistantMessages"
             WHERE "conversationId" = $1 AND "payload"->'card' IS NOT NULL ORDER BY "createdAt" DESC LIMIT 1`,
            [conversationId]
        );
        expect(storedPayload.rows[0]?.cardType).toBe('credentials');
        expect(storedPayload.rows[0]?.text).toBe(legacyText);

        await harness.pg.query(
            `UPDATE "OnboardingStates" SET "script" = jsonb_set("script", '{step}', '"pluggyRange"') WHERE "companyId" = $1`,
            [owner.company.id]
        );
        const rangeBlocked: Conversation = await act(owner, { type: 'PLUGGY_RANGE' });
        expect(rangeBlocked.step).toBe('bankConnect');

        await insertConnection(owner, 'active', new Date(Date.now() + 86_400_000));
        const continued: Conversation = await act(owner, { type: 'BANK_CONNECTED' });
        expect(continued.step).toBe('goal');
        expect(opened.status).toBe('active');
    });
});

describe('conversa do onboarding: integração bancária desligada (MALVO_DRIVER=off)', () => {
    const previousDriver: string | undefined = process.env['MALVO_DRIVER'];
    let harness: AllocationHarness;
    let origin: string;

    beforeAll(async () => {
        harness = await AllocationHarness.start('onboarding_spending_off', undefined, [], { MALVO_DRIVER: 'off' });
        origin = `http://127.0.0.1:${String(((harness.app.getHttpServer() as Server).address() as AddressInfo).port)}`;
    });

    afterAll(async () => {
        await harness.stop();
        if (previousDriver === undefined) {
            delete process.env['MALVO_DRIVER'];
        } else {
            process.env['MALVO_DRIVER'] = previousDriver;
        }
    });

    async function act(account: Account, body: Record<string, unknown>): Promise<Conversation> {
        const response = await harness.call<Conversation>(account.token, 'POST', ACTIONS, body);
        expect(response.status).toBe(200);
        return response.body;
    }

    async function send(account: Account, file: Buffer, name: string): Promise<Conversation> {
        const form: FormData = new FormData();
        form.append('file', new Blob([new Uint8Array(file)]), name);
        const response: Response = await fetch(`${origin}/onboarding/conversation/files`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${account.token}` }
        });
        expect(response.status).toBe(200);
        return (await response.json()) as Conversation;
    }

    async function assertStoredWithoutNewFormat(account: Account): Promise<void> {
        const stateRows = await harness.pg.query<{ script: unknown }>('SELECT "script" FROM "OnboardingStates" WHERE "companyId" = $1', [
            account.company.id
        ]);
        const messageRows = await harness.pg.query<{ payload: unknown }>(
            'SELECT "payload" FROM "AssistantMessages" WHERE "companyId" = $1 ORDER BY "createdAt" ASC',
            [account.company.id]
        );
        const raw: string = JSON.stringify({ state: stateRows.rows, messages: messageRows.rows });
        expect(raw).not.toContain('"bankConnect"');
        expect(raw).not.toContain('"path":"bank"');
        expect(raw).not.toContain('"BANK_CONNECTED"');
    }

    it('não oferece sincronização automática, completa o fluxo pelo extrato e não grava nenhum valor do formato novo no banco', async () => {
        const owner: Account = await harness.signUp('spending_off_flow');

        const chosen: Conversation = await act(owner, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        expect(chosen.step).toBe('spendPath');
        expect(last(chosen)?.text).toBe('Agora os gastos. Você pode mandar o extrato em OFX ou CSV, ou deixar para depois.');
        expect(last(chosen)?.payload?.chips?.map((chip: Chip): string => chip.id)).toEqual(['spendPath.statement', 'spendPath.later']);

        await act(owner, { type: 'SPEND_PATH', path: 'statement' });
        await act(owner, { type: 'PICK_BANK', bank: 'itau' });
        await send(owner, OFX_FILE, OFX_NAME);
        await act(owner, { type: 'REVIEW_UNCATEGORIZED', now: false });
        const done: Conversation = await act(owner, { type: 'GOAL', goalBps: 2000 });

        expect(done.status).toBe('done');
        await assertStoredWithoutNewFormat(owner);
    });

    it('redireciona path bank, botão antigo, texto digitado e conversa parada em passo antigo para o extrato sem gravar bankConnect', async () => {
        const byBank: Account = await harness.signUp('spending_off_bank');
        await act(byBank, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        const redirected: Conversation = await act(byBank, { type: 'SPEND_PATH', path: 'bank' });
        expect(redirected.step).toBe('statementBank');
        expect(redirected.messages.at(-2)?.text).toContain('indisponível');
        await assertStoredWithoutNewFormat(byBank);

        const byText: Account = await harness.signUp('spending_off_text');
        await act(byText, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        const typedRedirect: Conversation = await act(byText, { type: 'TEXT', text: 'quero sincronização automática' });
        expect(typedRedirect.step).toBe('statementBank');
        expect(typedRedirect.messages.at(-2)?.text).toContain('indisponível');
        await assertStoredWithoutNewFormat(byText);

        const legacy: Account = await harness.signUp('spending_off_legacy');
        await act(legacy, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        await harness.pg.query(
            `UPDATE "OnboardingStates" SET "script" = jsonb_set("script", '{step}', '"pluggySecret"') WHERE "companyId" = $1`,
            [legacy.company.id]
        );
        const recovered: Conversation = await act(legacy, { type: 'CREDENTIALS_SAVED' });
        expect(recovered.step).toBe('statementBank');
        expect(recovered.messages.at(-2)?.text).toContain('indisponível');
        await assertStoredWithoutNewFormat(legacy);
    });

    async function seedStoppedConversation(
        label: string,
        step: string,
        text: string,
        payload: Record<string, unknown>
    ): Promise<{ readonly account: Account; readonly conversationId: string }> {
        const account: Account = await harness.signUp(label);
        await act(account, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        const conversation = await harness.pg.query<{ id: string }>(
            'SELECT "id" FROM "AssistantConversations" WHERE "companyId" = $1 AND "kind" = \'onboarding\'',
            [account.company.id]
        );
        const conversationId: string = conversation.rows[0]?.id ?? '';
        await harness.pg.query(
            `UPDATE "AssistantMessages" SET "createdAt" = "createdAt" - interval '5 seconds' WHERE "conversationId" = $1`,
            [conversationId]
        );
        await harness.pg.query(
            `INSERT INTO "AssistantMessages" ("id", "companyId", "conversationId", "role", "status", "text", "payload", "createdAt", "updatedAt")
             VALUES ($1, $2, $3, 'vera', 'done', $4, $5::jsonb, now() - interval '1 second', now() - interval '1 second')`,
            [crypto.randomUUID(), account.company.id, conversationId, text, JSON.stringify(payload)]
        );
        await harness.pg.query(
            `UPDATE "OnboardingStates" SET "script" = jsonb_set("script", '{step}', to_jsonb($2::text)) WHERE "companyId" = $1`,
            [account.company.id, step]
        );
        return { account, conversationId };
    }

    async function snapshotConversation(account: Account, conversationId: string): Promise<string> {
        const state = await harness.pg.query('SELECT "script", "updatedAt" FROM "OnboardingStates" WHERE "companyId" = $1', [
            account.company.id
        ]);
        const messages = await harness.pg.query(
            'SELECT "id", "text", "payload", "updatedAt" FROM "AssistantMessages" WHERE "conversationId" = $1 ORDER BY "createdAt" ASC',
            [conversationId]
        );
        return JSON.stringify({ state: state.rows, messages: messages.rows });
    }

    it('GET /onboarding/conversation sem ação antes oculta cartão, botão e texto do banco nos passos antigos e em bankConnect, sem gravar no banco, e o botão mostrado funciona', async () => {
        const cases: readonly {
            readonly label: string;
            readonly step: string;
            readonly text: string;
            readonly expectedText: string;
            readonly payload: Record<string, unknown>;
        }[] = [
            {
                label: 'off_get_spend_path',
                step: 'spendPath',
                text: 'Agora os gastos. Você pode ligar a sincronização automática ou mandar o extrato.',
                expectedText: SPEND_PATH_TEXT_WITHOUT_BANK,
                payload: {
                    chips: [
                        { id: 'spendPath.pluggy', label: 'Sincronização automática', action: { type: 'SPEND_PATH', path: 'pluggy' } },
                        { id: 'spendPath.statement', label: 'Mandar o extrato', action: { type: 'SPEND_PATH', path: 'statement' } },
                        { id: 'spendPath.later', label: 'Depois', quiet: true, action: { type: 'SPEND_PATH', path: 'later' } }
                    ]
                }
            },
            {
                label: 'off_get_pluggy_secret',
                step: 'pluggySecret',
                text: 'A sincronização automática funciona pelo Meu Pluggy, com a sua própria conta. É só leitura: nada sai do seu banco. O passo a passo está abaixo; quando tiver os códigos, cola no cartão.',
                expectedText: BANK_CONNECT_UNAVAILABLE_TEXT,
                payload: {
                    card: {
                        type: 'credentials',
                        provider: 'pluggy',
                        submit: 'PUT /spending/connections/credentials',
                        guide: { key: 'pluggy', title: 'Meu Pluggy' }
                    }
                }
            },
            {
                label: 'off_get_pluggy_widget',
                step: 'pluggyWidget',
                text: 'Guardei a chave cifrada e testei: está funcionando.\n\nAgora abre a janela do Meu Pluggy aqui mesmo e entra com a sua conta. Eu pego seus bancos sozinha, sem você copiar nada.',
                expectedText: BANK_CONNECT_UNAVAILABLE_TEXT,
                payload: {
                    card: {
                        type: 'pluggyConnect',
                        connector: 'MeuPluggy',
                        token: 'POST /spending/connections/connect-token',
                        result: 'POST /spending/connections/connect-result'
                    }
                }
            },
            {
                label: 'off_get_pluggy_range',
                step: 'pluggyRange',
                text: 'Recebi 1 conexão do Meu Pluggy.\n\nNa primeira sincronização eu trago o histórico que o banco liberar; depois, atualizo sozinha.',
                expectedText: BANK_CONNECT_UNAVAILABLE_TEXT,
                payload: {
                    chips: [{ id: 'pluggyRange.ok', label: 'Combinado', action: { type: 'PLUGGY_RANGE' } }]
                }
            },
            {
                label: 'off_get_bank_connect',
                step: 'bankConnect',
                text: 'Escolha seu banco abaixo para trazer os gastos automaticamente pelo Open Finance.',
                expectedText: BANK_CONNECT_UNAVAILABLE_TEXT,
                payload: {
                    card: {
                        type: 'bankConnect',
                        institutions: 'GET /spending/connections/institutions',
                        start: 'POST /spending/connections',
                        check: 'POST /spending/connections/:id/check'
                    },
                    chips: [
                        {
                            id: 'spendPath.statement',
                            label: 'Prefiro mandar o extrato',
                            quiet: true,
                            action: { type: 'SPEND_PATH', path: 'statement' }
                        }
                    ]
                }
            }
        ];

        for (const entry of cases) {
            const { account, conversationId } = await seedStoppedConversation(entry.label, entry.step, entry.text, entry.payload);
            const beforeGet: string = await snapshotConversation(account, conversationId);

            const opened = await harness.call<Conversation>(account.token, 'GET', '/onboarding/conversation');

            expect(opened.status, entry.step).toBe(200);
            expect(await snapshotConversation(account, conversationId), entry.step).toBe(beforeGet);
            const tail: Message | undefined = last(opened.body);
            expect(tail?.text, entry.step).toBe(entry.expectedText);
            expect(tail?.text.toLowerCase(), entry.step).not.toContain('escolha seu banco');
            expect(tail?.payload?.card, entry.step).toBeUndefined();
            expect(tail?.payload?.open, entry.step).toBe(true);
            const chips: Chip[] = tail?.payload?.chips ?? [];
            expect(
                chips.some(
                    (chip: Chip): boolean =>
                        chip.action['type'] === 'PLUGGY_RANGE' ||
                        (chip.action['type'] === 'SPEND_PATH' && (chip.action['path'] === 'bank' || chip.action['path'] === 'pluggy'))
                ),
                entry.step
            ).toBe(false);
            const statementChip: Chip | undefined = chips.find(
                (chip: Chip): boolean => chip.action['type'] === 'SPEND_PATH' && chip.action['path'] === 'statement'
            );
            expect(statementChip, entry.step).toBeDefined();

            const clicked: Conversation = await act(account, statementChip?.action ?? {});
            expect(clicked.step, entry.step).toBe('statementBank');
            expect(
                last(clicked)?.payload?.chips?.some((chip: Chip): boolean => chip.action['type'] === 'PICK_BANK'),
                entry.step
            ).toBe(true);
        }
    });

    it('em spendPath com integração desligada, GET /onboarding/conversation preserva o texto de pergunta solta, recusa de arquivo de investimentos e confirmação de descarte', async () => {
        const askedAccount: Account = await harness.signUp('off_get_spend_path_text');
        await act(askedAccount, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        await act(askedAccount, { type: 'TEXT', text: 'quanto rendeu?' });
        const askedOpened = await harness.call<Conversation>(askedAccount.token, 'GET', '/onboarding/conversation');
        expect(askedOpened.status).toBe(200);
        expect(last(askedOpened.body)?.text).toContain('ainda não respondo perguntas soltas');
        expect(last(askedOpened.body)?.text).not.toBe(SPEND_PATH_TEXT_WITHOUT_BANK);
        expect(last(askedOpened.body)?.payload?.chips?.map((chip: Chip): string => chip.id)).toEqual([
            'spendPath.statement',
            'spendPath.later'
        ]);

        const fileAccount: Account = await harness.signUp('off_get_spend_path_investment_file');
        await act(fileAccount, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        await send(fileAccount, readFileSync(B3_NEGOTIATION_FIXTURE), 'b3-negociacao.xlsx');
        const refusedOpened = await harness.call<Conversation>(fileAccount.token, 'GET', '/onboarding/conversation');
        expect(refusedOpened.status).toBe(200);
        expect(last(refusedOpened.body)?.text).toContain('Esse parece um arquivo de investimentos, e você deixou Investimentos desligado.');
        expect(last(refusedOpened.body)?.text).not.toBe(SPEND_PATH_TEXT_WITHOUT_BANK);
        expect(last(refusedOpened.body)?.payload?.chips?.map((chip: Chip): string => chip.id)).toEqual([
            'enable.portfolio',
            'enable.portfolio.skip'
        ]);

        await act(fileAccount, { type: 'CONFIGURE_MODULE', module: 'portfolio', now: false });
        const discardedOpened = await harness.call<Conversation>(fileAccount.token, 'GET', '/onboarding/conversation');
        expect(discardedOpened.status).toBe(200);
        expect(last(discardedOpened.body)?.text).toBe('Descartei o arquivo. Seguimos de onde paramos.');
        expect(last(discardedOpened.body)?.payload?.chips?.map((chip: Chip): string => chip.id)).toEqual([
            'spendPath.statement',
            'spendPath.later'
        ]);

        await act(fileAccount, { type: 'TEXT', text: 'quero ligar gastos' });
        const alreadyOnOpened = await harness.call<Conversation>(fileAccount.token, 'GET', '/onboarding/conversation');
        expect(alreadyOnOpened.status).toBe(200);
        expect(last(alreadyOnOpened.body)?.text).toBe('Gastos já está ligado.');
        expect(last(alreadyOnOpened.body)?.payload?.chips?.map((chip: Chip): string => chip.id)).toEqual([
            'spendPath.statement',
            'spendPath.later'
        ]);
    });
});
