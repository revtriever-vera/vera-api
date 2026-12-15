import { AddressInfo, Server } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { MockLlmDriver } from '../../../src/core/llm/drivers/mock-llm.driver';
import { sustainMoneyOf, sustainPercentOf } from '../../../src/modules/self-sustain/domain/sustain-text';
import { fixture } from '../../support/statement-fixtures';
import { Account, AllocationHarness } from '../support/allocation-harness';
import { seedPrototypeAssets, seedUsdRate } from '../support/portfolio-seed';

interface Message {
    readonly role: string;
    readonly text: string;
    readonly payload?: { readonly chips?: unknown[]; readonly card?: Record<string, unknown>; readonly open: boolean };
}

interface Conversation {
    readonly status: string;
    readonly step: string;
    readonly messages: Message[];
}

interface SustainBody {
    readonly state: string;
    readonly portfolio: { readonly totalMinor: number } | null;
    readonly sustainable: { readonly monthlyMinor: number } | null;
    readonly spending: { readonly averageMinor: number | null; readonly months: string[] } | null;
    readonly coverage: { readonly totalBps: number } | null;
}

const ACTIONS: string = '/onboarding/conversation/actions';
const OFX_NAME: string = 'itau-conta-1.02.ofx';
const SUSTAIN_WORDS: RegExp = /sustent|A conta:/;

function texts(conversation: Conversation): string[] {
    return conversation.messages.map((message: Message): string => message.text);
}

function sustainMessages(conversation: Conversation): string[] {
    return texts(conversation).filter((text: string): boolean => SUSTAIN_WORDS.test(text));
}

describe('conversa do onboarding: a Vera diz o número do sustento', () => {
    let harness: AllocationHarness;
    let origin: string;
    let generate: MockInstance;
    let assetIds: Record<string, string>;

    beforeAll(async () => {
        harness = await AllocationHarness.start('onboarding_sustain');
        origin = `http://127.0.0.1:${String(((harness.app.getHttpServer() as Server).address() as AddressInfo).port)}`;
        generate = vi.spyOn(harness.app.get(MockLlmDriver, { strict: false }), 'generate');
        assetIds = await seedPrototypeAssets(harness);
        await seedUsdRate(harness);
    });

    beforeEach(() => {
        generate.mockReset();
        generate.mockRejectedValue(new Error('model must not be called'));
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

    async function sendOfx(account: Account): Promise<Conversation> {
        const form: FormData = new FormData();
        form.append('file', new Blob([new Uint8Array(fixture(OFX_NAME))]), OFX_NAME);
        const response: Response = await fetch(`${origin}/onboarding/conversation/files`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${account.token}` }
        });
        expect(response.status).toBe(200);
        return (await response.json()) as Conversation;
    }

    async function registerBankTitle(account: Account): Promise<Conversation> {
        const position = await harness.call(account.token, 'POST', '/positions', { assetId: assetIds.ITUB4, quantity: '1000' });
        expect(position.status).toBe(201);
        await act(account, { type: 'PICK_SOURCES', sources: ['bank'] });
        return act(account, { type: 'BANK_FIXED', issuer: 'Banco Exemplo' });
    }

    async function toStatement(account: Account): Promise<void> {
        await act(account, { type: 'TARGET', choice: 'later' });
        await act(account, { type: 'SPEND_PATH', path: 'statement' });
        await act(account, { type: 'PICK_BANK', bank: 'itau' });
    }

    async function paidUsage(account: Account): Promise<number> {
        const rows = await harness.pg.query('SELECT 1 FROM "PaidUsageEntries" WHERE "companyId" = $1', [account.company.id]);
        return rows.rowCount ?? 0;
    }

    it('carteira e extrato: a fala vem depois do extrato, com os números do GET /sustain e a conta em uma linha, uma vez, e o resumo repete', async () => {
        const owner: Account = await harness.signUp('sustain_both');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: true });
        const titled: Conversation = await registerBankTitle(owner);
        expect(sustainMessages(titled)).toEqual([]);
        await toStatement(owner);

        const read: Conversation = await sendOfx(owner);

        const sustain = await harness.call<SustainBody>(owner.token, 'GET', '/sustain');
        expect(sustain.body.state).toBe('ready');
        const monthly: string = sustainMoneyOf(sustain.body.sustainable?.monthlyMinor ?? 0, 'pt-BR');
        const average: string = sustainMoneyOf(sustain.body.spending?.averageMinor ?? 0, 'pt-BR');
        const percent: string = sustainPercentOf(sustain.body.coverage?.totalBps ?? 0, 'pt-BR');
        const months: number = sustain.body.spending?.months.length ?? 0;
        const speech: string[] = sustainMessages(read);
        expect(speech).toHaveLength(1);
        const [coverage, math] = speech[0]?.split('\n\n') ?? [];
        expect(coverage).toContain(`Seus investimentos já sustentam ${percent} dos seus gastos: ${monthly} por mês de ${average}.`);
        expect(math).toBe(
            `A conta: ${sustainMoneyOf(sustain.body.portfolio?.totalMinor ?? 0, 'pt-BR')} × 4% ao ano ÷ 12, comparado com a média dos seus gastos de ${String(months)} ${months === 1 ? 'mês' : 'meses'}. O detalhe fica no topo da Visão geral.`
        );
        expect(read.messages.at(-1)?.payload?.open).toBe(true);
        expect(read.messages.at(-1)?.payload?.chips?.length).toBeGreaterThan(0);
        expect(read.messages.at(-1)?.text).toBe(speech[0]);
        expect(read.messages.at(-2)?.text).toContain('sem categoria');

        const later: Conversation = await act(owner, { type: 'REVIEW_UNCATEGORIZED', now: false });
        await act(owner, { type: 'GOAL', goalBps: 1000 });
        const done: Conversation = await act(owner, { type: 'AI_CONSENT', allow: false });

        expect(sustainMessages(later)).toHaveLength(1);
        expect(done.status).toBe('done');
        expect(done.messages.at(-1)?.payload?.card).toEqual({ type: 'summary' });
        expect(done.messages.at(-1)?.text).toBe(
            `Seus investimentos já sustentam ${percent} dos seus gastos: ${monthly} por mês de ${average}.`
        );
        expect(done.messages.at(-2)?.text).toBe('Pronto, sua conta está montada. Aqui está o que ficou:');
        expect(generate).not.toHaveBeenCalled();
        expect(await paidUsage(owner)).toBe(0);
    });

    it('só Investimentos: depois da carteira, a metade que existe e o convite para ligar os Gastos', async () => {
        const owner: Account = await harness.signUp('sustain_portfolio');
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: false });

        const titled: Conversation = await registerBankTitle(owner);

        const sustain = await harness.call<SustainBody>(owner.token, 'GET', '/sustain');
        expect(sustain.body.state).toBe('needs_spending_module');
        expect(sustainMessages(titled)).toEqual([
            `Seus investimentos sustentam ${sustainMoneyOf(sustain.body.sustainable?.monthlyMinor ?? 0, 'pt-BR')} por mês. Se você ligar os Gastos, eu digo quanto disso paga da sua vida.`
        ]);
        expect(titled.messages.at(-1)?.payload?.open).toBe(true);
        expect(generate).not.toHaveBeenCalled();
    });

    it('carteira em outra moeda base: nenhuma frase de sustento, nem no resumo', async () => {
        const owner: Account = await harness.signUp('sustain_usd');
        const settings = await harness.call(owner.token, 'PUT', '/allocation/settings', { baseCurrency: 'USD' });
        expect(settings.status).toBe(200);
        await act(owner, { type: 'CHOOSE_MODULES', portfolio: true, spending: true });
        await registerBankTitle(owner);
        await toStatement(owner);

        await sendOfx(owner);
        await act(owner, { type: 'REVIEW_UNCATEGORIZED', now: false });
        await act(owner, { type: 'GOAL', goalBps: null });
        const done: Conversation = await act(owner, { type: 'AI_CONSENT', allow: false });

        expect(done.status).toBe('done');
        expect(sustainMessages(done)).toEqual([]);
    });
});
