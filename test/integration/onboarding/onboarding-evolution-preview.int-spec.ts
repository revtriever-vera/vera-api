import { readFileSync } from 'node:fs';
import { AddressInfo, Server } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, MockInstance, vi } from 'vitest';
import { MockLlmDriver } from '../../../src/core/llm/drivers/mock-llm.driver';
import { Account, AllocationHarness } from '../support/allocation-harness';

interface Message {
    readonly role: string;
    readonly text: string;
    readonly payload?: { readonly card?: Record<string, unknown>; readonly open: boolean };
}

interface Conversation {
    readonly step: string;
    readonly messages: Message[];
}

interface Evolution {
    readonly firstContribution: { readonly month: string; readonly totalMinor: number } | null;
}

const ACTIONS: string = '/onboarding/conversation/actions';
const FLAG: string = 'ONBOARDING_EVOLUTION_CARD_ENABLED';
const FIXTURES: string = join(__dirname, '..', '..', 'fixtures', 'investment-import', 'generated');
const B3_SYMBOLS: readonly string[] = ['PETR4', 'VALE3', 'ITUB4', 'BOVA11', 'HGLG11', 'AAPL34', 'XPML11', 'IVVB11'];
const PREVIEW_TEXT: RegExp =
    /^Desde [a-z]{3}\/\d{4} você fez \d+ operaç(ão|ões)( e aportou R\$\s[\d.]+,\d{2})?\. Estou montando a sua evolução mês a mês\.$/;

function fixture(path: string): Buffer {
    return readFileSync(join(FIXTURES, path));
}

function previewsOf(conversation: Conversation): Message[] {
    return conversation.messages.filter((message: Message): boolean => message.text.startsWith('Desde '));
}

interface Flow {
    readonly harness: AllocationHarness;
    readonly generate: MockInstance;
    act(account: Account, body: Record<string, unknown>): Promise<Conversation>;
    send(account: Account, file: string): Promise<Conversation>;
}

async function startFlow(label: string): Promise<Flow> {
    const harness: AllocationHarness = await AllocationHarness.start(label);
    const origin: string = `http://127.0.0.1:${String(((harness.app.getHttpServer() as Server).address() as AddressInfo).port)}`;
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
    const generate: MockInstance = vi.spyOn(harness.app.get(MockLlmDriver, { strict: false }), 'generate');
    return {
        harness,
        generate,
        async act(account: Account, body: Record<string, unknown>): Promise<Conversation> {
            const response = await harness.call<Conversation>(account.token, 'POST', ACTIONS, body);
            expect(response.status).toBe(200);
            return response.body;
        },
        async send(account: Account, file: string): Promise<Conversation> {
            const form: FormData = new FormData();
            form.append('file', new Blob([new Uint8Array(fixture(file))]), file.split('/').at(-1) ?? file);
            const response: Response = await fetch(`${origin}/onboarding/conversation/files`, {
                method: 'POST',
                body: form,
                headers: { authorization: `Bearer ${account.token}` }
            });
            expect(response.status).toBe(200);
            return (await response.json()) as Conversation;
        }
    };
}

async function throughB3(flow: Flow, account: Account): Promise<{ negotiated: Conversation; saved: Conversation }> {
    await flow.act(account, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });
    await flow.act(account, { type: 'PICK_SOURCES', sources: ['b3'] });
    await flow.send(account, 'b3/b3-negociacao.xlsx');
    const negotiated: Conversation = await flow.act(account, { type: 'CONFIRM_IMPORT' });
    await flow.send(account, 'b3/b3-movimentacao.xlsx');
    return { negotiated, saved: await flow.act(account, { type: 'CONFIRM_IMPORT' }) };
}

async function recorded(harness: AllocationHarness, account: Account): Promise<{ operations: number; firstMonth: string | null }> {
    const result = await harness.pg.query<{ operations: string; first: string | null }>(
        `SELECT count(*)::text AS "operations",
                to_char(min(o."tradeDate") FILTER (WHERE o."kind" IN ('buy','sell') AND o."appliedToPosition"), 'YYYY-MM') AS "first"
         FROM "InvestmentOperations" o
         WHERE o."companyId" = $1 AND o."deletedAt" IS NULL
           AND EXISTS (SELECT 1 FROM "Positions" p
                       WHERE p."companyId" = o."companyId" AND p."assetId" = o."assetId" AND p."deletedAt" IS NULL
                         AND p."holderUserId" IS NOT DISTINCT FROM o."holderUserId")`,
        [account.company.id]
    );
    const row: { operations: string; first: string | null } | undefined = result.rows[0];
    return { operations: Number(row?.operations ?? 0), firstMonth: row?.first ?? null };
}

async function llmCalls(harness: AllocationHarness, account: Account): Promise<number> {
    const result = await harness.pg.query(`SELECT 1 FROM "LlmCalls" WHERE "companyId" = $1`, [account.company.id]);
    return result.rowCount ?? 0;
}

describe('roteiro do onboarding: prévia da evolução com o cartão ligado', () => {
    let flow: Flow;

    beforeAll(async () => {
        process.env[FLAG] = 'true';
        flow = await startFlow('onboarding_evolution_on');
    });

    afterAll(async () => {
        delete process.env['ONBOARDING_EVOLUTION_CARD_ENABLED'];
        vi.restoreAllMocks();
        await flow.harness.stop();
    });

    it('depois do CONFIRM_IMPORT da Movimentação, a fala seguinte leva o cartão com os números das operações gravadas', async () => {
        const owner: Account = await flow.harness.signUp('evolution_on');
        const { negotiated, saved } = await throughB3(flow, owner);

        expect(previewsOf(negotiated)).toEqual([]);
        const index: number = saved.messages.findIndex(
            (message: Message): boolean => message.payload?.card?.['type'] === 'evolutionPreview'
        );
        const preview: Message | undefined = saved.messages[index];
        expect(saved.messages[index - 1]?.text).toMatch(/^Salvei na carteira:/);
        expect(saved.messages[index + 1]?.text).toMatch(/^Quer definir a carteira-alvo agora\?/);
        expect(saved.step).toBe('target');
        expect(preview?.text).toMatch(PREVIEW_TEXT);

        const facts: { operations: number; firstMonth: string | null } = await recorded(flow.harness, owner);
        const evolution: Evolution = (await flow.harness.call<Evolution>(owner.token, 'GET', '/portfolio/evolution')).body;
        expect(facts.operations).toBeGreaterThan(0);
        expect(preview?.payload?.card).toEqual({
            type: 'evolutionPreview',
            firstMonth: facts.firstMonth,
            operationCount: facts.operations,
            contributionMinor: evolution.firstContribution?.totalMinor,
            currency: 'BRL',
            status: 'building',
            href: '/portfolio/evolution'
        });
        expect(evolution.firstContribution?.month).toBe(facts.firstMonth);
        expect(flow.generate).not.toHaveBeenCalled();
        expect(await llmCalls(flow.harness, owner)).toBe(0);
    });

    it('mandar a mesma B3 de novo não repete o cartão', async () => {
        const owner: Account = await flow.harness.signUp('evolution_twice');
        await throughB3(flow, owner);

        const again: Conversation = await flow.send(owner, 'b3/b3-movimentacao.xlsx');

        expect(previewsOf(again)).toHaveLength(1);
    });

    it('uma importação de cripto não manda o cartão', async () => {
        const owner: Account = await flow.harness.signUp('evolution_crypto');
        await flow.act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });
        await flow.act(owner, { type: 'PICK_SOURCES', sources: ['crypto'] });
        await flow.act(owner, { type: 'PICK_EXCHANGE', exchange: 'binance' });
        await flow.send(owner, 'crypto/binance-trades.csv');

        const saved: Conversation = await flow.act(owner, { type: 'CONFIRM_IMPORT' });

        expect(previewsOf(saved)).toEqual([]);
        expect(saved.messages.some((message: Message): boolean => message.payload?.card?.['type'] === 'evolutionPreview')).toBe(false);
    });
});

describe('roteiro do onboarding: prévia da evolução com o cartão desligado', () => {
    let flow: Flow;

    beforeAll(async () => {
        delete process.env['ONBOARDING_EVOLUTION_CARD_ENABLED'];
        flow = await startFlow('onboarding_evolution_off');
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        await flow.harness.stop();
    });

    it('a fala sai só com o texto, sem cartão', async () => {
        const owner: Account = await flow.harness.signUp('evolution_off');
        const { saved } = await throughB3(flow, owner);

        const previews: Message[] = previewsOf(saved);
        expect(previews).toHaveLength(1);
        expect(previews[0]?.text).toMatch(PREVIEW_TEXT);
        expect(previews[0]?.payload).toEqual({ open: false });
        expect(saved.messages.some((message: Message): boolean => message.payload?.card?.['type'] === 'evolutionPreview')).toBe(false);
    });
});
