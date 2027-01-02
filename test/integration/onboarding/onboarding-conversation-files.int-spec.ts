import { readFileSync } from 'node:fs';
import { AddressInfo, Server } from 'node:net';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { MockLlmDriver } from '../../../src/core/llm/drivers/mock-llm.driver';
import { asRole } from '../../support/as-role';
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

interface ProblemBody {
    readonly type: string;
}

const ACTIONS: string = '/onboarding/conversation/actions';
const FIXTURES: string = join(__dirname, '..', '..', 'fixtures', 'investment-import', 'generated');
const B3_SYMBOLS: readonly string[] = ['PETR4', 'VALE3', 'ITUB4', 'BOVA11', 'HGLG11', 'AAPL34', 'XPML11', 'IVVB11'];

function fixture(path: string): Buffer {
    return readFileSync(join(FIXTURES, path));
}

function last(conversation: Conversation): Message | undefined {
    return conversation.messages.at(-1);
}

function snapshotAnswer(positions: Record<string, unknown>[]): string {
    return JSON.stringify({ documentType: 'screenshot', currency: 'BRL', operations: null, notes: null, positions });
}

describe('conversa do onboarding: arquivos de investimentos', () => {
    let harness: AllocationHarness;
    let origin: string;
    let llm: MockLlmDriver;
    let generate: MockInstance;

    beforeAll(async () => {
        harness = await AllocationHarness.start('onboarding_files');
        origin = `http://127.0.0.1:${String(((harness.app.getHttpServer() as Server).address() as AddressInfo).port)}`;
        for (const symbol of B3_SYMBOLS) {
            await harness.pg.query(
                `INSERT INTO "Assets" ("id","market","externalId","symbol","name","kind","typeGroup","suggestedClassKey","currency","quotesProvider","quantityDecimals")
                 VALUES ($1,'B3',$2,$2,$2,'stock','acoes_br','acoes_br','BRL','brapi',0)`,
                [crypto.randomUUID(), symbol]
            );
        }
        for (const [symbol, externalId] of [
            ['BTC', 'bitcoin'],
            ['ETH', 'ethereum']
        ] as const) {
            await harness.pg.query(
                `INSERT INTO "Assets" ("id","market","externalId","symbol","name","kind","typeGroup","suggestedClassKey","currency","quotesProvider","quantityDecimals","rank")
                 VALUES ($1,'CRYPTO',$2,$3,$2,'crypto','cripto','cripto','USD','coingecko',8,1)`,
                [crypto.randomUUID(), externalId, symbol]
            );
        }
        await harness.pg.query(
            `INSERT INTO "ExchangeRates" ("id","currency","date","brlPerUnit","source") VALUES ($1,'USD','2025-06-10',5.6,'ptax')`,
            [crypto.randomUUID()]
        );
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

    async function upload<T = Conversation>(
        account: Account,
        file: Buffer | null,
        name: string,
        fields: Record<string, string> = {}
    ): Promise<Reply<T>> {
        const form: FormData = new FormData();
        for (const [key, value] of Object.entries(fields)) {
            form.append(key, value);
        }
        if (file !== null) {
            form.append('file', new Blob([new Uint8Array(file)]), name);
        }
        const response: Response = await fetch(`${origin}/onboarding/conversation/files`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${account.token}` }
        });
        return { status: response.status, body: (await response.json()) as T };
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

    async function quantityOf(account: Account, symbol: string): Promise<number | null> {
        const rows = await harness.pg.query<{ quantity: string }>(
            `SELECT p."quantity" FROM "Positions" p JOIN "Assets" a ON a."id" = p."assetId"
             WHERE p."companyId" = $1 AND a."symbol" = $2 AND p."deletedAt" IS NULL`,
            [account.company.id, symbol]
        );
        const row: { quantity: string } | undefined = rows.rows[0];
        return row === undefined ? null : Number(row.quantity);
    }

    async function averagePriceOf(account: Account, symbol: string): Promise<string | null | undefined> {
        const rows = await harness.pg.query<{ averagePrice: string | null }>(
            `SELECT p."averagePrice" FROM "Positions" p JOIN "Assets" a ON a."id" = p."assetId"
             WHERE p."companyId" = $1 AND a."symbol" = $2 AND p."deletedAt" IS NULL`,
            [account.company.id, symbol]
        );
        return rows.rows[0]?.averagePrice;
    }

    it('Só investimentos: a Negociação e a Movimentação são lidas direto, conferidas, e só gravam com CONFIRM_IMPORT', async () => {
        const owner: Account = await harness.signUp('files_b3');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });
        const asked: Conversation = await act(owner, { type: 'PICK_SOURCES', sources: ['b3'] });
        expect(last(asked)?.payload?.card).toMatchObject({ type: 'upload', guide: { key: 'b3neg', checked: true } });

        const review: Conversation = await send(owner, fixture('b3/b3-negociacao.xlsx'), 'b3-negociacao.xlsx');

        expect(review.step).toBe('b3File');
        expect(last(review)?.text).toMatch(/^Foi isso que eu vi no arquivo: \d+ operações em \d+ ativos\./);
        expect(last(review)?.payload?.card).toMatchObject({ type: 'review', source: 'b3', missingCost: false });
        expect(await count('InvestmentImports', owner)).toBe(0);
        expect(await quantityOf(owner, 'PETR4')).toBeNull();

        const saved: Conversation = await act(owner, { type: 'CONFIRM_IMPORT' });
        expect(saved.step).toBe('b3Movement');
        expect(await count('InvestmentImports', owner)).toBe(1);
        expect(await quantityOf(owner, 'PETR4')).toBeGreaterThan(0);

        const movement: Conversation = await send(owner, fixture('b3/b3-movimentacao.xlsx'), 'b3-movimentacao.xlsx');
        expect(last(movement)?.payload?.card).toMatchObject({ type: 'review' });
        await act(owner, { type: 'CONFIRM_IMPORT' });
        const done: Conversation = await act(owner, { type: 'TARGET', choice: 'later' });

        expect(done).toMatchObject({ status: 'done', pending: [{ key: 'portfolio.target' }] });
        expect(await count('InvestmentImports', owner)).toBe(2);
        expect(generate).not.toHaveBeenCalled();
    });

    it('a Posição da B3 recebe a explicação e não abre revisão', async () => {
        const owner: Account = await harness.signUp('files_position');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });
        await act(owner, { type: 'PICK_SOURCES', sources: ['b3'] });

        const reply: Conversation = await send(owner, fixture('b3/b3-posicao.xlsx'), 'b3-posicao.xlsx');

        expect(last(reply)?.text).toBe(
            'Esse é o relatório de Posição. Ele serve para conferir, mas não monta a carteira: preciso da Negociação e da Movimentação.'
        );
        expect((await harness.call(owner.token, 'POST', ACTIONS, { type: 'CONFIRM_IMPORT' })).status).toBe(409);
    });

    it('Os dois, permissão negada: o PDF da Avenue pede a permissão, negar não envia nada e cria a pendência', async () => {
        const owner: Account = await harness.signUp('files_denied');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: true });
        await act(owner, { type: 'PICK_SOURCES', sources: ['b3', 'ext'] });
        await send(owner, fixture('b3/b3-negociacao.xlsx'), 'b3-negociacao.xlsx');
        await act(owner, { type: 'CONFIRM_IMPORT' });
        await act(owner, { type: 'NO_FILE' });
        await act(owner, { type: 'PICK_BROKER', broker: 'avenue' });
        const previewsBefore: number = await count('InvestmentImportPreviews', owner);

        const asked: Conversation = await send(owner, fixture('avenue/avenue-2026-07.pdf'), 'avenue-2026-07.pdf');

        expect(last(asked)?.payload?.card).toEqual({ type: 'consent', fileName: 'avenue-2026-07.pdf', resend: { modelConsent: true } });
        const refused = await harness.call<ProblemBody>(owner.token, 'POST', ACTIONS, { type: 'CONSENT', allow: true });
        expect(refused.status).toBe(409);

        const denied: Conversation = await act(owner, { type: 'CONSENT', allow: false });
        const finished: Conversation = await act(owner, { type: 'TARGET', choice: 'later' });

        expect(denied.messages.at(-2)?.text).toBe('Não enviei nada. Descartei o arquivo e anotei para você cadastrar à mão depois.');
        expect(finished.pending.map((item: { key: string }) => item.key)).toEqual([
            'portfolio.b3Movement',
            'portfolio.foreignManual',
            'portfolio.target'
        ]);
        expect(finished.step).toBe('spendPath');
        expect(generate).not.toHaveBeenCalled();
        expect(await count('InvestmentImportPreviews', owner)).toBe(previewsBefore);
        const calls = await harness.pg.query('SELECT 1 FROM "LlmCalls" WHERE "companyId" = $1', [owner.company.id]);
        expect(calls.rowCount).toBe(0);
    });

    it('na tela nova o print passa direto à conferência com a versão 2, sem um segundo envio', async () => {
        const owner: Account = await harness.signUp('files_unified');
        await setNewVera(harness, owner, true);
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });
        await act(owner, { type: 'PICK_SOURCES', sources: ['crypto'] });
        await act(owner, { type: 'PICK_EXCHANGE', exchange: 'selfcustody' });
        const print: Buffer = await sharp({ create: { width: 414, height: 300, channels: 3, background: '#ffffff' } })
            .png()
            .toBuffer();

        expect((await upload(owner, print, 'print.png', { modelConsent: 'true' })).status).toBe(428);
        expect(generate).not.toHaveBeenCalled();
        await allowModel(harness, owner);
        llm.enqueue(snapshotAnswer([{ block: 'equities', symbol: 'PETR4', quantity: '227', price: '38.52' }]));
        const review: Conversation = await send(owner, print, 'print.png');

        expect(generate).toHaveBeenCalledTimes(1);
        expect(last(review)?.payload?.card).toMatchObject({ type: 'review', source: 'model' });
        expect(await quantityOf(owner, 'PETR4')).toBeNull();
    });

    it('Cripto na carteira própria: o print só vai ao modelo com a permissão daquele arquivo, e a conferência avisa do preço', async () => {
        const owner: Account = await harness.signUp('files_wallet');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });
        await act(owner, { type: 'PICK_SOURCES', sources: ['crypto'] });
        const asked: Conversation = await act(owner, { type: 'PICK_EXCHANGE', exchange: 'selfcustody' });
        expect(last(asked)?.payload?.card).toMatchObject({ guide: { key: 'selfcustody', checked: true } });
        const print: Buffer = await sharp({ create: { width: 410, height: 300, channels: 3, background: '#ffffff' } })
            .png()
            .toBuffer();

        const consent: Conversation = await send(owner, print, 'print-carteira.png', { modelConsent: 'true' });
        expect(last(consent)?.payload?.card).toMatchObject({ type: 'consent' });
        expect(generate).not.toHaveBeenCalled();

        llm.enqueue(snapshotAnswer([{ block: 'equities', symbol: 'PETR4', quantity: '227', price: '38.52' }]));
        const review: Conversation = await send(owner, print, 'print-carteira.png', { modelConsent: 'true' });

        expect(generate).toHaveBeenCalledTimes(1);
        expect(review.messages.at(-2)).toMatchObject({ role: 'person', text: 'Permitir este envio' });
        expect(last(review)?.text).toContain('O print não traz o preço de compra');
        expect(last(review)?.payload?.card).toMatchObject({ type: 'review', source: 'model', missingCost: true });
        expect(await quantityOf(owner, 'PETR4')).toBeNull();

        await act(owner, { type: 'CONFIRM_IMPORT' });
        expect(generate).toHaveBeenCalledTimes(1);
        expect(await quantityOf(owner, 'PETR4')).toBe(227);
    });

    it.each(['BRL', 'USD'])(
        'Cripto na carteira própria: o print só com saldos (sem preço, em %s) mostra as moedas e as quantidades e grava a quantidade',
        async (currency: string) => {
            const { account, print } = await walletStep(`files_wallet_balances_${currency.toLowerCase()}`);
            llm.enqueue(
                JSON.stringify({
                    documentType: 'screenshot',
                    currency,
                    operations: null,
                    notes: null,
                    positions: [
                        { block: 'equities', symbol: 'BTC', quantity: '0.0125', price: null },
                        { block: 'equities', symbol: 'ETH', quantity: '1.8', price: null }
                    ]
                })
            );

            const review: Conversation = await send(account, print, 'print-carteira.png', { modelConsent: 'true' });

            expect(last(review)?.text).toContain('Foi isso que eu vi no arquivo: 2 operações em 2 ativos.');
            expect(last(review)?.text).toContain('O print não traz o preço de compra');
            expect(last(review)?.payload?.card).toMatchObject({
                type: 'review',
                missingCost: true,
                positions: [
                    { ticker: 'BTC', quantity: '0.0125' },
                    { ticker: 'ETH', quantity: '1.8' }
                ]
            });
            expect(await quantityOf(account, 'BTC')).toBeNull();

            await act(account, { type: 'CONFIRM_IMPORT' });

            expect(await quantityOf(account, 'BTC')).toBe(0.0125);
            expect(await quantityOf(account, 'ETH')).toBe(1.8);
            expect(await averagePriceOf(account, 'BTC')).toBeNull();
            expect(await averagePriceOf(account, 'ETH')).toBeNull();
        }
    );

    async function walletStep(label: string): Promise<{ account: Account; print: Buffer }> {
        const account: Account = await harness.signUp(label);
        await act(account, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });
        await act(account, { type: 'PICK_SOURCES', sources: ['crypto'] });
        await act(account, { type: 'PICK_EXCHANGE', exchange: 'selfcustody' });
        const print: Buffer = await sharp({ create: { width: 420 + label.length, height: 300, channels: 3, background: '#ffffff' } })
            .png()
            .toBuffer();
        await send(account, print, 'print-carteira.png');
        return { account, print };
    }

    it('a leitura pelo modelo no onboarding conta na cota de IA; com a cota estourada responde usage.cap_reached sem chamar o modelo', async () => {
        const reader: { account: Account; print: Buffer } = await walletStep('files_quota');
        llm.enqueue(snapshotAnswer([{ block: 'equities', symbol: 'PETR4', quantity: '10', price: '38.52' }]));

        await send(reader.account, reader.print, 'print-carteira.png', { modelConsent: 'true' });

        const usage = await harness.pg.query<{ feature: string; task: string }>(
            'SELECT "feature", "task" FROM "PaidUsageEntries" WHERE "companyId" = $1',
            [reader.account.company.id]
        );
        expect(usage.rows).toEqual([{ feature: 'ai', task: 'investment_extract' }]);

        const capped: { account: Account; print: Buffer } = await walletStep('files_quota_capped');
        await harness.pg.query(
            `INSERT INTO "PaidUsageEntries" ("id","companyId","period","feature","task","referenceId","costMicros","outcome")
             VALUES ($1,$2,to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM'),'ai','summary_month','seed',100000000,'answered')`,
            [crypto.randomUUID(), capped.account.company.id]
        );
        const before: Conversation = (await harness.call<Conversation>(capped.account.token, 'GET', '/onboarding/conversation')).body;
        generate.mockClear();

        const blocked: Reply<ProblemBody> = await upload<ProblemBody>(capped.account, capped.print, 'print-carteira.png', {
            modelConsent: 'true'
        });

        expect([blocked.status, blocked.body.type]).toEqual([429, 'usage.cap_reached']);
        expect(generate).not.toHaveBeenCalled();
        const after: Conversation = (await harness.call<Conversation>(capped.account.token, 'GET', '/onboarding/conversation')).body;
        expect(after.messages).toHaveLength(before.messages.length);
        expect(last(after)?.payload?.card).toMatchObject({ type: 'consent' });
    });

    it('o CSV da Binance é lido direto, sem modelo', async () => {
        const owner: Account = await harness.signUp('files_binance');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });
        await act(owner, { type: 'PICK_SOURCES', sources: ['crypto'] });
        await act(owner, { type: 'PICK_EXCHANGE', exchange: 'binance' });

        const review: Conversation = await send(owner, fixture('crypto/binance-trades.csv'), 'binance-trades.csv');
        await act(owner, { type: 'CONFIRM_IMPORT' });

        expect(last(review)?.payload?.card).toMatchObject({ type: 'review', source: 'crypto_csv' });
        expect(await quantityOf(owner, 'BTC')).toBeGreaterThan(0);
        expect(generate).not.toHaveBeenCalled();
    });

    it('com Investimentos desligado, o arquivo oferece "Ligar Investimentos e ler", e aceitar liga o módulo e lê', async () => {
        const owner: Account = await harness.signUp('files_module_off');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: false, spending: true });
        const negotiation: Buffer = fixture('b3/b3-negociacao.xlsx');

        const offer: Conversation = await send(owner, negotiation, 'b3-negociacao.xlsx');
        expect(last(offer)?.payload?.chips?.map((chip: Chip) => chip.label)).toEqual(['Ligar Investimentos e ler', 'Agora não']);
        expect(offer.modules.portfolio).toBe(false);

        const enabled: Conversation = await send(owner, negotiation, 'b3-negociacao.xlsx', { enableModule: 'portfolio' });

        expect(enabled).toMatchObject({ status: 'active', step: 'b3File', modules: { portfolio: true, spending: true } });
        expect(last(enabled)?.payload?.card).toMatchObject({ type: 'review' });
        const me = await harness.call<{ modules: Conversation['modules'] }>(owner.token, 'GET', '/auth/me');
        expect(me.body.modules).toEqual({ portfolio: true, spending: true });
        expect(await count('InvestmentImports', owner)).toBe(0);
    });

    it('a Negociação antes de escolher liga Investimentos pelo arquivo', async () => {
        const owner: Account = await harness.signUp('files_welcome');

        const reply: Conversation = await send(owner, fixture('b3/b3-negociacao.xlsx'), 'b3-negociacao.xlsx');

        expect(reply.modules).toEqual({ portfolio: true, spending: false });
        expect(reply.messages.at(-2)).toMatchObject({
            role: 'system',
            text: 'Investimentos ligado pelo arquivo. Gastos fica desligado; dá para ligar depois.'
        });
        expect(last(reply)?.payload?.card).toMatchObject({ type: 'review' });
    });

    it('sem arquivo responde 400, módulo inválido responde 400 e quem tem papel Leitura recebe 403', async () => {
        const owner: Account = await harness.signUp('files_invalid');
        const viewer: Account = await asRole(harness, owner, 'viewer');

        const missing: Reply<ProblemBody> = await upload<ProblemBody>(owner, null, 'x');
        const wrongModule: Reply<ProblemBody> = await upload<ProblemBody>(owner, fixture('b3/b3-negociacao.xlsx'), 'a.xlsx', {
            enableModule: 'cooking'
        });
        const forbidden: Reply<ProblemBody> = await upload<ProblemBody>(viewer, fixture('b3/b3-negociacao.xlsx'), 'a.xlsx');

        expect(missing).toMatchObject({ status: 400, body: { type: 'file.required' } });
        expect(wrongModule.status).toBe(400);
        expect(forbidden.status).toBe(403);
    });
});
