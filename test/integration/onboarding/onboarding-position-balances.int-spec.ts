import { readFileSync } from 'node:fs';
import { AddressInfo, Server } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, MockInstance } from 'vitest';
import { MockLlmDriver } from '../../../src/core/llm/drivers/mock-llm.driver';
import type { PositionPreview } from '../../../src/modules/investment-import/services/position-intake.service';
import type { OnboardingConversationView } from '../../../src/modules/onboarding/validation/onboarding-conversation.schemas';
import type { HoldingsResponse, OverviewResponse } from '../../../src/modules/portfolio/validation/portfolio.schemas';
import { asRole } from '../../support/as-role';
import { Account, AllocationHarness } from '../support/allocation-harness';

const ACTIONS: string = '/onboarding/conversation/actions';
const PREVIEW: string = '/onboarding/conversation/positions/preview';
const MESSAGE: string = '20 mil em CDB no Nubank, 5 mil em PETR4, 10 mil no Tesouro IPCA';
const POSITIONS = [
    { product: 'CDB', institution: 'Nubank', amountCents: 2000000, currency: 'BRL', status: 'ready' },
    { product: 'PETR4', institution: null, amountCents: 500000, currency: 'BRL', status: 'ready' },
    { product: 'Tesouro IPCA', institution: null, amountCents: 1000000, currency: 'BRL', status: 'ready' }
] as const;

describe('saldos declarados no onboarding', () => {
    let harness: AllocationHarness;
    let model: MockLlmDriver;
    let generate: MockInstance;

    beforeAll(async () => {
        harness = await AllocationHarness.start('position_balances');
        await harness.pg.query(
            `INSERT INTO "ExchangeRates" ("id","currency","date","brlPerUnit","source") VALUES ($1,'USD',CURRENT_DATE,5.6,'ptax')`,
            [crypto.randomUUID()]
        );
        model = harness.app.get(MockLlmDriver, { strict: false });
        generate = vi.spyOn(model, 'generate');
        for (const [symbol, kind, group] of [
            ['PETR4', 'stock', 'acoes_br'],
            ['HGLG11', 'fii', 'fii']
        ] as const) {
            await harness.pg.query(
                `INSERT INTO "Assets" ("id","market","externalId","symbol","name","kind","typeGroup","suggestedClassKey","currency","quotesProvider","quantityDecimals")
             VALUES ($1,'B3',$2,$2,$2,$3,$4,$4,'BRL','brapi',0)`,
                [crypto.randomUUID(), symbol, kind, group]
            );
        }
    });

    beforeEach(() => {
        model.clear();
        generate.mockClear();
    });
    afterAll(async () => {
        vi.restoreAllMocks();
        await harness.stop();
    });

    async function act(owner: Account, body: unknown): Promise<OnboardingConversationView> {
        const response = await harness.call<OnboardingConversationView>(owner.token, 'POST', ACTIONS, body);
        expect(response.status).toBe(200);
        return response.body;
    }

    async function start(label: string, allow: boolean): Promise<Account> {
        const owner: Account = await harness.signUp(label);
        const chosen: OnboardingConversationView = await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });
        expect(chosen.messages.at(-1)?.payload?.card).toMatchObject({ positionInput: 'consent' });
        if (allow) await act(owner, { type: 'AI_CONSENT', allow: true });
        return owner;
    }

    async function overview(owner: Account): Promise<OverviewResponse> {
        const response = await harness.call<OverviewResponse>(owner.token, 'GET', '/portfolio/overview');
        expect(response.status).toBe(200);
        return response.body;
    }

    it('uma mensagem, uma confirmação e R$ 35 mil na carteira com comparação à meta, sem repetição', async () => {
        const owner: Account = await start('balances', true);
        model.enqueue(JSON.stringify({ positions: POSITIONS }));
        const preview = await harness.call<PositionPreview>(owner.token, 'POST', PREVIEW, { text: MESSAGE, modelConsent: true });
        expect(preview.status).toBe(200);
        expect(preview.body.positions).toEqual([
            { ...POSITIONS[0], classKey: null },
            { ...POSITIONS[1], classKey: 'acoes_br' },
            { ...POSITIONS[2], classKey: 'rf_ipca' }
        ]);
        expect((await overview(owner)).totalMinor).toBe(0);
        const confirm = { type: 'CONFIRM_POSITIONS', positions: preview.body.positions };
        const saved: OnboardingConversationView = await act(owner, confirm);
        expect(saved.step).toBe('target');
        expect(saved.pending.map((item) => item.key)).toContain('portfolio.positionDetails');
        expect(JSON.stringify(saved.messages)).not.toContain(MESSAGE);
        expect((await harness.call(owner.token, 'POST', ACTIONS, confirm)).status).toBe(409);
        expect(generate).toHaveBeenCalledTimes(1);
        const portfolio: OverviewResponse = await overview(owner);
        expect(portfolio).toMatchObject({ totalMinor: 3500000, unclassifiedMinor: 2000000 });
        expect(portfolio.classes.find((item) => item.systemKey === 'acoes_br')).toMatchObject({ shareBps: 1429, deviationBps: -71 });
        expect(portfolio.classes.find((item) => item.systemKey === 'rf_ipca')).toMatchObject({ shareBps: 2857, deviationBps: 1657 });
        expect(await harness.call(owner.token, 'GET', '/net-worth')).toMatchObject({
            status: 200,
            body: { netMinor: 3500000, investments: { included: true, valueMinor: 3500000 } }
        });
        const holdings = await harness.call<HoldingsResponse>(owner.token, 'GET', '/portfolio/holdings');
        expect(holdings.body.data).toHaveLength(3);
        expect(holdings.body.data.every((row) => row.declared && row.quantity === null && row.unitPrice === null)).toBe(true);
        const other: Account = await harness.signUp('other_balances');
        expect((await overview(other)).totalMinor).toBe(0);
        const cdb = holdings.body.data.find((row) => row.symbol === 'CDB');
        expect(cdb?.name).toContain('Nubank');
        const path: string = '/positions/' + String(cdb?.id);
        expect((await harness.call(other.token, 'DELETE', path)).status).toBe(404);
        expect((await harness.call(owner.token, 'DELETE', path)).status).toBe(204);
        expect((await overview(owner)).totalMinor).toBe(1500000);
    });

    it('um print passa pelo driver mock, mantém a linha não reconhecida e permite corrigir sem reler', async () => {
        const owner: Account = await start('print_balances', true);
        const print: Buffer = readFileSync('test/fixtures/investment-import/generated/prints/tela-nitida.png');
        const body: FormData = new FormData();
        body.append('file', new Blob([new Uint8Array(print)]), 'print.png');
        body.append('modelConsent', 'true');
        model.enqueue(
            JSON.stringify({
                positions: [
                    { ...POSITIONS[1], amountCents: 874404 },
                    { ...POSITIONS[1], product: '????', status: 'unrecognized', amountCents: 949200 }
                ]
            })
        );
        const origin: string = 'http://127.0.0.1:' + String(((harness.app.getHttpServer() as Server).address() as AddressInfo).port);
        const response: Response = await fetch(origin + PREVIEW + '/file', {
            method: 'POST',
            body,
            headers: { authorization: 'Bearer ' + owner.token }
        });
        expect(response.status).toBe(200);
        const preview: PositionPreview = (await response.json()) as PositionPreview;
        expect(preview.positions).toMatchObject([{ product: 'PETR4', classKey: 'acoes_br' }, { status: 'unrecognized' }]);
        expect((await harness.call(owner.token, 'POST', ACTIONS, { type: 'CONFIRM_POSITIONS', positions: preview.positions })).status).toBe(
            400
        );
        expect((await overview(owner)).totalMinor).toBe(0);
        await act(owner, {
            type: 'CONFIRM_POSITIONS',
            positions: [preview.positions[0], { ...preview.positions[1], product: 'HGLG11', status: 'ready' }]
        });
        expect((await overview(owner)).classes.find((item) => item.systemKey === 'fii')?.valueMinor).toBe(949200);
        expect(generate).toHaveBeenCalledTimes(1);
    });

    it('recusa lote inteiro com ticker inexistente e aceita o valor corrigido em centavos', async () => {
        const owner: Account = await start('invalid_balances', true);
        const rejected = await harness.call(owner.token, 'POST', ACTIONS, {
            type: 'CONFIRM_POSITIONS',
            positions: [POSITIONS[0], { ...POSITIONS[1], product: 'ZZZZ99' }]
        });
        expect(rejected).toMatchObject({ status: 422, body: { type: 'import.unresolved_position', meta: { index: 1 } } });
        expect((await overview(owner)).totalMinor).toBe(0);
        await act(owner, { type: 'CONFIRM_POSITIONS', positions: [{ ...POSITIONS[0], amountCents: 12345 }] });
        expect((await overview(owner)).totalMinor).toBe(12345);
    });

    it('bloqueia viewer, ausência de consentimento e envio não autorizado antes de chamar o modelo', async () => {
        const owner: Account = await start('consent_balances', false);
        const viewer: Account = await asRole(harness, owner, 'viewer');
        const request = { text: MESSAGE, modelConsent: true };
        expect((await harness.call(viewer.token, 'POST', PREVIEW, request)).status).toBe(403);
        expect(await harness.call(owner.token, 'POST', PREVIEW, request)).toMatchObject({
            status: 403,
            body: { type: 'ai.consent_required' }
        });
        await act(owner, { type: 'AI_CONSENT', allow: true });
        expect(await harness.call(owner.token, 'POST', PREVIEW, { text: MESSAGE })).toMatchObject({
            status: 428,
            body: { type: 'model.confirmation_required' }
        });
        const manual: OnboardingConversationView = await act(owner, { type: 'PICK_SOURCES', sources: ['bank'] });
        expect(manual.messages.at(-1)?.payload?.card).toMatchObject({ type: 'fixedIncome', submit: 'POST /fixed-income/titles' });
        expect((await harness.call(owner.token, 'POST', PREVIEW, request)).status).toBe(409);
        expect(generate).not.toHaveBeenCalled();
    });
});
