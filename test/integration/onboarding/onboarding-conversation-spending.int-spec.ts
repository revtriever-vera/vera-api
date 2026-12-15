import { AddressInfo, Server } from 'node:net';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { MockLlmDriver } from '../../../src/core/llm/drivers/mock-llm.driver';
import { fixture } from '../../support/statement-fixtures';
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
const OFX_TRANSACTIONS: number = 4;

const READ_TRANSACTIONS: unknown[] = [
    { date: '2026-10-01', description: 'SALARIO EMPRESA EXEMPLO', amountMinor: 500000 },
    { date: '2026-10-03', description: 'PADARIA EXEMPLO', amountMinor: -1290 },
    { date: '2026-10-05', description: 'PIX ENVIADO FULANA', amountMinor: -15000 }
];

async function statementPdf(marker: string): Promise<Buffer> {
    const document: PDFDocument = await PDFDocument.create();
    const font = await document.embedFont(StandardFonts.Helvetica);
    const page = document.addPage([595, 842]);
    const lines: string[] = [
        `BANCO EXEMPLO - EXTRATO ${marker}`,
        'Periodo: 01/10/2026 a 31/10/2026',
        '01/10/2026 SALARIO EMPRESA EXEMPLO 5.000,00',
        '03/10/2026 PADARIA EXEMPLO -12,90',
        '05/10/2026 PIX ENVIADO FULANA -150,00'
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

        const read: Conversation = await send(owner, fixture(OFX_NAME), OFX_NAME);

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

        const aiAsked: Conversation = await act(owner, { type: 'GOAL', goalBps: 1000 });
        expect(aiAsked.step).toBe('aiConsent');
        const done: Conversation = await act(owner, { type: 'AI_CONSENT', allow: false });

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
        form.append('file', new Blob([new Uint8Array(fixture(OFX_NAME))]), OFX_NAME);
        const first: Response = await fetch(`${origin}/spending/imports`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${owner.token}` }
        });
        expect(first.status).toBe(201);
        await toStatement(owner, 'itau');

        const again: Conversation = await send(owner, fixture(OFX_NAME), OFX_NAME);

        expect(again.messages.at(-2)?.text).toBe('Li o extrato, mas essas transações já estavam aqui: nada novo foi salvo. Seguindo.');
        expect(again.step).toBe('goal');
        expect(await accountNames(owner)).toEqual(['Minha conta Itaú']);
        expect(await count('Transactions', owner)).toBe(OFX_TRANSACTIONS);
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
            'Foi isso que eu vi no arquivo: 3 transações de 01/10/2026 a 05/10/2026, com R$ 162,90 de saídas e R$ 5.000,00 de entradas. Confere antes de eu salvar nos gastos.'
        );
        expect(last(review)?.payload?.card).toMatchObject({ type: 'review', module: 'spending', transactions: 3, outflowMinor: 16290 });
        expect(await count('StatementImportPreviews', owner)).toBe(1);
        expect(await count('Transactions', owner)).toBe(0);
        expect(await count('TransactionImports', owner)).toBe(0);
        expect(await count('FinancialAccounts', owner)).toBe(0);

        const saved: Conversation = await act(owner, { type: 'CONFIRM_STATEMENT' });

        expect(
            saved.messages.some((message: Message): boolean =>
                message.text.startsWith('Li 3 transações de 01/10/2026 a 05/10/2026 e salvei em Nubank.')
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
        form.append('file', new Blob([new Uint8Array(fixture(OFX_NAME))]), OFX_NAME);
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

        const offered: Conversation = await send(owner, fixture(OFX_NAME), OFX_NAME);

        expect(last(offered)?.payload?.chips?.map((chip: Chip): string => chip.label)).toEqual(['Ligar Gastos e ler', 'Agora não']);
        expect(await count('Transactions', owner)).toBe(0);

        const enabled: Conversation = await send(owner, fixture(OFX_NAME), OFX_NAME, { enableModule: 'spending' });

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

    it('reabre o guia com a colagem na etapa 3 e recebe os bancos pela janela sem expor as chaves na conversa', async () => {
        const owner: Account = await harness.signUp('spending_connector');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        await act(owner, { type: 'SPEND_PATH', path: 'pluggy' });
        const { body }: Reply<Conversation> = await harness.call<Conversation>(owner.token, 'GET', '/onboarding/conversation');
        expect(body.step).toBe('pluggySecret');
        expect(last(body)?.payload?.card).toMatchObject({
            type: 'credentials',
            guide: { steps: [expect.any(String), expect.any(String), expect.stringMatching(/cole/i), expect.stringMatching(/e-mail/)] }
        });

        const clientId: string = crypto.randomUUID();
        const clientSecret: string = crypto.randomUUID();
        const path: string = '/spending/connections';
        expect((await harness.call(owner.token, 'PUT', `${path}/credentials`, { clientId, clientSecret })).status).toBe(200);
        const widget: Conversation = await act(owner, { type: 'CREDENTIALS_SAVED' });
        expect(last(widget)?.payload?.card).toMatchObject({ type: 'pluggyConnect' });
        expect(await harness.call(owner.token, 'POST', `${path}/connect-token`)).toMatchObject({
            status: 200,
            body: { accessToken: expect.any(String), connectorId: expect.any(Number) }
        });
        const itemIds: string[] = ['00000000-0000-4000-8000-00000000a001', '00000000-0000-4000-8000-00000000a002'];
        expect((await harness.call(owner.token, 'POST', `${path}/connect-result`, { itemIds })).status).toBe(200);
        const connected: Conversation = await act(owner, { type: 'PLUGGY_CONNECTED' });
        expect(connected.step).toBe('pluggyRange');
        expect(connected.messages.slice(widget.messages.length)).toContainEqual(
            expect.objectContaining({ text: expect.stringContaining('Recebi 2 conexões') })
        );
        expect(JSON.stringify(connected)).not.toContain(clientSecret);
        expect(JSON.stringify(connected)).not.toContain(clientId);
    });

    it('"Sem meta" não grava nada, e CREDENTIALS_SAVED sem credencial salva pede o cartão de novo', async () => {
        const owner: Account = await harness.signUp('spending_nogoal');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        await act(owner, { type: 'SPEND_PATH', path: 'pluggy' });

        const missing: Conversation = await act(owner, { type: 'CREDENTIALS_SAVED' });

        expect(missing.step).toBe('pluggySecret');
        expect(last(missing)?.payload?.card).toMatchObject({
            type: 'credentials',
            retry: true,
            submit: 'PUT /spending/connections/credentials'
        });

        await act(owner, { type: 'SPEND_PATH', path: 'statement' });
        await act(owner, { type: 'PICK_BANK', bank: 'nubank' });
        await act(owner, { type: 'NO_FILE' });
        await act(owner, { type: 'GOAL', goalBps: null });
        const done: Conversation = await act(owner, { type: 'AI_CONSENT', allow: false });

        expect(done.status).toBe('done');
        expect(await savingsGoalBps(owner)).toBeNull();
        expect((await harness.call(owner.token, 'POST', ACTIONS, { type: 'GOAL', goalBps: 1500 })).status).toBe(400);
    });
    it('a renda dita na meta vira a renda declarada, e a conta nova dá a permissão de IA no último passo', async () => {
        const owner: Account = await harness.signUp('spending_income_ai');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        const goalAsked: Conversation = await act(owner, { type: 'SPEND_PATH', path: 'later' });
        expect(last(goalAsked)?.payload?.card).toEqual({ type: 'income', currency: 'BRL' });

        const asked: Conversation = await act(owner, { type: 'GOAL', goalBps: 2000, incomeMinor: 800_000 });

        expect(asked.step).toBe('aiConsent');
        expect(last(asked)?.payload?.card).toEqual({ type: 'aiConsent' });
        const settings = await harness.call<{ savingsGoalBps: number; incomeMode: string; declaredIncomeMinor: number | null }>(
            owner.token,
            'GET',
            '/spending/settings'
        );
        expect(settings.body).toEqual({
            timezone: 'America/Sao_Paulo',
            savingsGoalBps: 2000,
            incomeMode: 'declared',
            declaredIncomeMinor: 800_000
        });

        const done: Conversation = await act(owner, { type: 'AI_CONSENT', allow: true });

        expect(done.status).toBe('done');
        const consent = await harness.call<{ granted: boolean; source: string | null }>(owner.token, 'GET', '/ai/consent');
        expect(consent.body).toMatchObject({ granted: true, source: 'onboarding' });
        expect(generate).not.toHaveBeenCalled();
    });
});
