import { AddressInfo, Server } from 'node:net';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LlmDriverCall } from '../../src/core/llm/drivers/llm-driver';
import { MockLlmDriver } from '../../src/core/llm/drivers/mock-llm.driver';
import { LlmToolDefinition } from '../../src/core/llm/llm.types';
import { QueueEnvelope } from '../../src/core/queue/queue.types';
import { AssistantTurnRequestedHandler } from '../../src/modules/assistant-chat/access/queue/assistant-turn.handler';
import { PlanContractService } from '../../src/modules/plans/services/plan-contract.service';
import { DateUtil } from '../../src/shared/utils/date.util';
import { POSITION_SEEDS, PositionSeed } from '../support/portfolio-fixtures';
import { allowModel, grantAfterCap, setNewVera } from './support/ai-consent';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedAsset, seedUsdRate } from './support/portfolio-seed';
import { CapturingPublisher, PublishedMessage } from './support/queue';

const HOSTED_ENV: Record<string, string> = {
    DEPLOYMENT_MODE: 'hosted',
    WHATSAPP_ACCESS_TOKEN: 'hosted-token-1a2b3c4d5e6f',
    WHATSAPP_PHONE_NUMBER_ID: '104857600000099',
    WHATSAPP_VERIFY_TOKEN: 'hosted-verify-1a2b3c4d',
    WHATSAPP_APP_SECRET: 'hosted-app-secret-1a2b3c4d',
    WHATSAPP_WABA_ID: '200000000000099',
    WHATSAPP_DISPLAY_NUMBER: '+55 11 4000-0000',
    LLM_REPEAT_LIMIT: '1000'
};

const TODAY: string = DateUtil.todayInBrazil();
const PRINT_DATE: string = DateUtil.onlyDateString(DateUtil.addDays(new Date(`${TODAY}T12:00:00Z`), -1));
const PRICE_USE = { toolUseId: 'use-price', name: 'manual_price_update', input: {} };
const IMPORT_USE = { toolUseId: 'use-import', name: 'investment_import', input: {} };

interface StartedBody {
    readonly turnId: string;
}

interface Reply<T> {
    readonly status: number;
    readonly body: T;
}

interface ActionSummary {
    readonly id: string;
    readonly tool: string;
    readonly summary: string;
    readonly status: string;
    readonly resultText: string | null;
}

interface TurnBody {
    readonly status: string;
    readonly answer?: { readonly text: string; readonly action: ActionSummary | null };
}

interface ProblemBody {
    readonly type: string;
}

interface HoldingBody {
    readonly assetId: string | null;
    readonly valueSource: string;
    readonly priceDate: string | null;
}

interface ManualPriceBody {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly conversion: { readonly fromPrice: string; readonly fromCurrency: string } | null;
}

interface PrintRow {
    readonly block: string;
    readonly symbol: string;
    readonly quantity: string;
    readonly price: string;
    readonly currency: string;
}

function readingOf(rows: readonly PrintRow[], currency: string, periodEnd: string | null): string {
    return JSON.stringify({
        documentType: 'screenshot',
        currency,
        totalMinor: null,
        periodEnd,
        operations: [],
        notes: null,
        positions: rows
    });
}

function seedOf(symbol: string): PositionSeed {
    return POSITION_SEEDS.find((seed: PositionSeed) => seed.symbol === symbol) as PositionSeed;
}

describe('assistant chat: o print da corretora atualiza os preços', () => {
    const publisher: CapturingPublisher = new CapturingPublisher();
    let harness: AllocationHarness;
    let origin: string;
    let llm: MockLlmDriver;
    let cursor: number = 0;
    let requests: LlmDriverCall[] = [];
    let printSize: number = 400;
    const ids: Record<string, string> = {};

    beforeAll(async () => {
        Object.assign(process.env, HOSTED_ENV);
        harness = await AllocationHarness.start('assistant_price_update', publisher);
        origin = `http://127.0.0.1:${String(((harness.app.getHttpServer() as Server).address() as AddressInfo).port)}`;
        for (const symbol of ['AAPL', 'VOO', 'BTC']) {
            ids[symbol] = await seedAsset(harness, seedOf(symbol), true);
        }
        ids['MSFT'] = await seedAsset(harness, seedOf('MSFT'), false);
        await seedUsdRate(harness, '5');
        llm = harness.app.get(MockLlmDriver, { strict: false });
        const original: MockLlmDriver['generate'] = llm.generate.bind(llm);
        vi.spyOn(llm, 'generate').mockImplementation((call: LlmDriverCall) => {
            requests.push(call);
            return original(call);
        });
    });

    afterEach(() => {
        requests = [];
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        for (const key of Object.keys(HOSTED_ENV)) {
            Reflect.deleteProperty(process.env, key);
        }
        await harness.stop();
    });

    async function premium(label: string): Promise<Account> {
        const account: Account = await harness.signUp(label);
        const contracts: PlanContractService = harness.app.get(PlanContractService, { strict: false });
        await harness.inCompany(account.company.id, async () => {
            await contracts.open('premium', { startsAt: new Date(), subscriptionId: crypto.randomUUID() });
        });
        await harness.call(account.token, 'PUT', '/ai/consent', { noticeVersion: 1, source: 'summary_card' });
        return account;
    }

    async function hold(account: Account, holdings: Record<string, string>): Promise<void> {
        for (const [symbol, quantity] of Object.entries(holdings)) {
            const response = await harness.call(account.token, 'POST', '/positions', { assetId: ids[symbol], quantity });
            expect(response.status).toBe(201);
        }
    }

    async function print(): Promise<Buffer> {
        printSize += 1;
        return sharp({ create: { width: printSize, height: 300, channels: 3, background: '#ffffff' } })
            .png()
            .toBuffer();
    }

    async function send<T>(token: string, fields: Record<string, string>): Promise<Reply<T>> {
        const form: FormData = new FormData();
        for (const [key, value] of Object.entries(fields)) {
            form.append(key, value);
        }
        form.append('file', new Blob([new Uint8Array(await print())]), 'print-corretora.png');
        const response: Response = await fetch(`${origin}/assistant/turns`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${token}` }
        });
        return { status: response.status, body: (await response.json()) as T };
    }

    async function drain(owner: Account): Promise<void> {
        while (cursor < publisher.published.length) {
            const message: PublishedMessage = publisher.published[cursor] as PublishedMessage;
            cursor += 1;
            if (message.type !== 'assistant-chat.turn.requested') {
                continue;
            }
            const envelope: QueueEnvelope = {
                type: message.type,
                requestId: 'int-test',
                companyId: owner.company.id,
                occurredAt: new Date().toISOString(),
                trace: {},
                payload: message.payload
            };
            await harness.inCompany(owner.company.id, async () =>
                harness.app.get(AssistantTurnRequestedHandler, { strict: false }).handle(envelope)
            );
        }
    }

    async function printTurn(owner: Account, reading: string, use: typeof PRICE_USE = PRICE_USE): Promise<ActionSummary> {
        llm.enqueue(reading);
        llm.enqueue({ text: '', toolUses: [use] });
        const started: Reply<StartedBody> = await send<StartedBody>(owner.token, { modelConsent: 'true' });
        expect(started.status).toBe(202);
        await drain(owner);
        const answered: Reply<TurnBody> = await harness.call<TurnBody>(owner.token, 'GET', `/assistant/turns/${started.body.turnId}`);
        expect(answered.body.status).toBe('done');
        return answered.body.answer?.action as ActionSummary;
    }

    async function manualPrices(owner: Account): Promise<ManualPriceBody[]> {
        const listed = await harness.call<{ data: ManualPriceBody[] }>(owner.token, 'GET', '/manual-prices');
        return listed.body.data;
    }

    async function holdingOf(owner: Account, symbol: string): Promise<HoldingBody> {
        const response = await harness.call<{ data: HoldingBody[] }>(owner.token, 'GET', '/portfolio/holdings');
        return response.body.data.find((item: HoldingBody) => item.assetId === ids[symbol]) as HoldingBody;
    }

    const US_PRINT: string = readingOf(
        [
            { block: 'equities', symbol: 'AAPL', quantity: '10', price: '230.10', currency: 'USD' },
            { block: 'equities', symbol: 'VOO', quantity: '2', price: '540.00', currency: 'USD' }
        ],
        'USD',
        PRINT_DATE
    );

    it('print dos EUA com as quantidades da carteira propõe atualizar os preços; confirmar grava com a data lida', async () => {
        const owner: Account = await premium('price-confirm');
        await hold(owner, { AAPL: '10', VOO: '2' });

        const action: ActionSummary = await printTurn(owner, US_PRINT);

        expect(action).toMatchObject({ tool: 'manual_price_update', status: 'open' });
        expect(action.summary).toMatch(/^Atualizar 2 preços: AAPL US\$ 230,10 · VOO US\$ 540,00, em \d{2}\/\d{2}\.$/);
        const assistantRequest: LlmDriverCall = requests.at(-2) as LlmDriverCall;
        expect((assistantRequest.request.tools ?? []).map((tool: LlmToolDefinition): string => tool.name)).toEqual(['manual_price_update']);
        expect(JSON.stringify(assistantRequest.request)).not.toContain('230.10');
        expect(await manualPrices(owner)).toEqual([]);

        const confirmed = await harness.call<ActionSummary>(owner.token, 'POST', `/assistant/actions/${action.id}/confirm`, {});

        expect(confirmed.status).toBe(200);
        expect(confirmed.body).toMatchObject({ status: 'confirmed', resultText: 'Preços atualizados: 2 ativos.' });
        const saved: ManualPriceBody[] = await manualPrices(owner);
        expect(saved.map((item) => [item.assetId, item.price, item.currency, item.priceDate]).sort()).toEqual(
            [
                [ids['AAPL'], '230.1', 'USD', PRINT_DATE],
                [ids['VOO'], '540', 'USD', PRINT_DATE]
            ].sort()
        );
        expect(await holdingOf(owner, 'AAPL')).toMatchObject({ valueSource: 'manual', priceDate: PRINT_DATE });
        expect(await holdingOf(owner, 'VOO')).toMatchObject({ valueSource: 'manual' });
    });

    it('cancelar não grava nada', async () => {
        const owner: Account = await premium('price-cancel');
        await hold(owner, { AAPL: '10', VOO: '2' });
        const action: ActionSummary = await printTurn(owner, US_PRINT);

        const canceled = await harness.call<ActionSummary>(owner.token, 'POST', `/assistant/actions/${action.id}/cancel`);

        expect(canceled.body.status).toBe('canceled');
        expect(await manualPrices(owner)).toEqual([]);
    });

    it('print de exchange em R$ grava o preço de BTC convertido para US$ pela PTAX', async () => {
        const owner: Account = await premium('price-crypto');
        await hold(owner, { BTC: '0.1' });
        const reading: string = readingOf(
            [{ block: 'crypto', symbol: 'BTC', quantity: '0.1', price: '512300.00', currency: 'BRL' }],
            'BRL',
            null
        );

        const action: ActionSummary = await printTurn(owner, reading);

        expect(action.tool).toBe('manual_price_update');
        expect(action.summary).toContain('BTC R$ 512.300,00');
        const confirmed = await harness.call<ActionSummary>(owner.token, 'POST', `/assistant/actions/${action.id}/confirm`, {});
        expect(confirmed.status).toBe(200);
        const [saved] = await manualPrices(owner);
        expect(saved).toMatchObject({ assetId: ids['BTC'], currency: 'USD', priceDate: TODAY });
        expect(Number(saved?.price)).toBeCloseTo(102460, 6);
        expect(saved?.conversion).toMatchObject({ fromPrice: '512300', fromCurrency: 'BRL' });
    });

    it('ativo com cotação automática fresca fica fora e o resumo diz isso', async () => {
        const owner: Account = await premium('price-fresh');
        await hold(owner, { AAPL: '10', MSFT: '3' });
        const reading: string = readingOf(
            [
                { block: 'equities', symbol: 'AAPL', quantity: '10', price: '230.10', currency: 'USD' },
                { block: 'equities', symbol: 'MSFT', quantity: '3', price: '410.00', currency: 'USD' }
            ],
            'USD',
            null
        );

        const action: ActionSummary = await printTurn(owner, reading);

        expect(action.summary).toContain('Atualizar 1 preço: AAPL US$ 230,10');
        expect(action.summary).toContain('MSFT já tem cotação automática.');
        await harness.call(owner.token, 'POST', `/assistant/actions/${action.id}/confirm`, {});
        expect((await manualPrices(owner)).map((item) => item.assetId)).toEqual([ids['AAPL']]);
    });

    it('ativo que a conta não tem, ou com outra quantidade, segue a proposta de importação de hoje', async () => {
        const owner: Account = await premium('price-import');
        await hold(owner, { AAPL: '10' });

        const action: ActionSummary = await printTurn(owner, US_PRINT, IMPORT_USE);

        expect(action.tool).toBe('investment_import');
        expect(await manualPrices(owner)).toEqual([]);
        const other: Account = await premium('price-import-quantity');
        await hold(other, { AAPL: '11', VOO: '2' });
        expect((await printTurn(other, US_PRINT, IMPORT_USE)).tool).toBe('investment_import');
    });

    it('na tela nova a confirmação do print no chat não substitui o aceite da conta', async () => {
        const owner: Account = await premium('price-unified');
        await hold(owner, { AAPL: '10', VOO: '2' });
        await setNewVera(harness, owner, true);
        const refused = await send<ProblemBody>(owner.token, { modelConsent: 'true' });
        expect(refused).toMatchObject({ status: 403, body: { type: 'ai.consent_required' } });
        await allowModel(harness, owner);
        expect((await send<ProblemBody>(owner.token, { modelConsent: 'false' })).status).toBe(428);
        expect(requests).toHaveLength(0);

        llm.enqueue(US_PRINT);
        llm.enqueue({ text: '', toolUses: [PRICE_USE] });
        const started = await send<StartedBody>(owner.token, { text: 'atualiza' });
        expect(started.status).toBe(202);
        await drain(owner);
        const answered = await harness.call<TurnBody>(owner.token, 'GET', `/assistant/turns/${started.body.turnId}`);
        expect(answered.body.status).toBe('done');
    });

    it('na tela nova o teto impede o envio do print pelo chat mesmo com permissão', async () => {
        const owner: Account = await harness.signUp('price-unified-cap');
        await grantAfterCap(harness, owner);
        const blocked = await send<ProblemBody>(owner.token, { text: 'atualiza' });

        expect(blocked).toMatchObject({ status: 429, body: { type: 'usage.cap_reached' } });
        expect(requests).toHaveLength(0);
    });

    it('a leitura conta no uso de IA da conta; sem o envio confirmado nada vai ao modelo; com a cota estourada, a resposta de limite', async () => {
        const owner: Account = await premium('price-usage');
        await hold(owner, { AAPL: '10', VOO: '2' });

        const refused: Reply<ProblemBody> = await send<ProblemBody>(owner.token, { text: 'atualiza' });

        expect([refused.status, refused.body.type]).toEqual([428, 'model.confirmation_required']);
        expect(requests).toHaveLength(0);
        await printTurn(owner, US_PRINT);
        const usage = await harness.pg.query<{ task: string }>('SELECT "task" FROM "PaidUsageEntries" WHERE "companyId" = $1', [
            owner.company.id
        ]);
        expect(usage.rows.map((row) => row.task)).toContain('investment_extract');

        const capped: Account = await harness.signUp('price-capped');
        await hold(capped, { AAPL: '10', VOO: '2' });
        await harness.pg.query(
            `INSERT INTO "PaidUsageEntries" ("id","companyId","period","feature","task","referenceId","costMicros","outcome")
             VALUES ($1,$2,to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM'),'ai','summary_month','seed',100000000,'answered')`,
            [crypto.randomUUID(), capped.company.id]
        );
        requests = [];
        const blocked: Reply<ProblemBody> = await send<ProblemBody>(capped.token, { modelConsent: 'true' });

        expect(blocked.status).toBe(429);
        expect(blocked.body.type).toBe('usage.cap_reached');
        expect(requests).toHaveLength(0);
    });

    it('ação vencida responde expired; posição mudada depois da proposta responde stale', async () => {
        const owner: Account = await premium('price-expiry');
        await hold(owner, { AAPL: '10', VOO: '2' });
        const expired: ActionSummary = await printTurn(owner, US_PRINT);
        await harness.pg.query(`UPDATE "AssistantPendingActions" SET "expiresAt" = now() - interval '1 minute' WHERE "id" = $1`, [
            expired.id
        ]);

        const late = await harness.call<ProblemBody>(owner.token, 'POST', `/assistant/actions/${expired.id}/confirm`, {});

        expect([late.status, late.body.type]).toEqual([409, 'assistant.action_expired']);
        const changed: ActionSummary = await printTurn(owner, US_PRINT);
        await harness.pg.query(`UPDATE "Positions" SET "quantity" = 11 WHERE "companyId" = $1 AND "assetId" = $2`, [
            owner.company.id,
            ids['AAPL']
        ]);
        const stale = await harness.call<ProblemBody>(owner.token, 'POST', `/assistant/actions/${changed.id}/confirm`, {});
        expect([stale.status, stale.body.type]).toEqual([409, 'assistant.confirmation_stale']);
        expect(await manualPrices(owner)).toEqual([]);
    });
});
