import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LlmDriverCall } from '../../src/core/llm/drivers/llm-driver';
import { MockLlmDriver } from '../../src/core/llm/drivers/mock-llm.driver';
import { JsonObject, LlmContentBlock, LlmMessage, LlmToolUse } from '../../src/core/llm/llm.types';
import { QueueEnvelope } from '../../src/core/queue/queue.types';
import { moneyText } from '../../src/modules/ai-assistant/domain/context/money-text';
import { AskVeraToolPort } from '../../src/modules/ai-assistant/services/ask-vera-tool.port';
import { AskVeraToolRegistry } from '../../src/modules/ai-assistant/services/ask-vera-tool.registry';
import { AssistantTurnRequestedHandler } from '../../src/modules/assistant-chat/access/queue/assistant-turn.handler';
import { WHATSAPP_CHANNEL_TOOLS } from '../../src/modules/whatsapp-chat/domain/channel-tools';
import { IndexSyncApplication } from '../../src/modules/fixed-income/application/index-sync.application';
import { addDays } from '../../src/modules/fixed-income/domain/curve/business-days';
import { MarketIndexSyncService } from '../../src/modules/market-data/services/market-index-sync.service';
import { PlanContractService } from '../../src/modules/plans/services/plan-contract.service';
import { forbiddenTermIn } from '../../src/modules/ai-assistant/domain/forbidden-terms';
import type { Sustain } from '../../src/modules/self-sustain/services/sustain-reader.service';
import type { SustainProjection } from '../../src/modules/self-sustain/services/sustain-projection.service';
import { SustainTextService } from '../../src/modules/self-sustain/services/sustain-text.service';
import { IncomingTransaction } from '../../src/modules/transactions/domain/transactions.types';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { SpendingDataset, SpendingDatasetService } from '../../src/modules/transactions/services/spending-dataset.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { DateUtil } from '../../src/shared/utils/date.util';
import { Account, AllocationHarness } from './support/allocation-harness';
import { addPrototypePositions, seedPrototypeAssets, seedUsdRate } from './support/portfolio-seed';
import { CapturingPublisher, PublishedMessage } from './support/queue';

process.env['FIXED_INCOME_INDEX_DRIVER'] = 'mock';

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
const POISON_TITLE: string = 'CDB do Joao da Silva';
const POISON_TITLE_EMAIL: string = 'LCI maria@example.test';
const POISON_OTHER_COMPANY: string = 'CDB Concorrente Confidencial';
const POISON_ITEM_NAME: string = 'Apto da Rua Joao da Silva 302';
const POISON_UUID_PATTERN: RegExp = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

const READ_TOOLS: readonly string[] = [
    'asset_lookup',
    'concentration_overview',
    'contribution_suggestion',
    'fixed_income_maturities',
    'fixed_income_vs_benchmark',
    'fund_performance',
    'goals_overview',
    'help_search',
    'list_categories',
    'market_benchmarks',
    'net_worth_overview',
    'portfolio_news',
    'portfolio_overview',
    'recurring_overview',
    'self_sustain',
    'spending_by_category',
    'spending_cuts',
    'spending_month_summary',
    'study_for_me',
    'study_search',
    'where_is'
];

const OWNER_ACTION_TOOLS: readonly string[] = ['goal_create', 'transaction_categorize', 'transaction_create'];

interface StartedBody {
    readonly turnId: string;
    readonly conversationId: string;
}

interface TurnBody {
    readonly status: string;
    readonly answer?: { readonly text: string; readonly source: string; readonly sentAvailable: boolean; readonly notice: string | null };
}

interface NetWorthBody {
    readonly baseCurrency: string;
    readonly netMinor: number;
    readonly assetsMinor: number;
    readonly debtsMinor: number;
    readonly investments: { readonly valueMinor: number };
}

interface NetWorthPayload {
    readonly patrimonio_liquido: string;
    readonly o_que_tem: string;
    readonly total_investido: string | null;
    readonly bens_informados: string;
    readonly o_que_deve: string;
    readonly sem_itens: boolean;
    readonly onde_informar: { readonly link: string };
    readonly itens: { readonly chave: string; readonly tipo: string; readonly lado: string; readonly estimado: boolean }[];
}

interface SentBody {
    readonly sent: { readonly tool: string; readonly payload: unknown }[];
}

function toolUse(name: string, input: JsonObject = {}): LlmToolUse {
    return { toolUseId: `use-${name}`, name, input };
}

function resultsOf(request: { readonly messages: readonly LlmMessage[] }): string[] {
    return request.messages.flatMap((message: LlmMessage): string[] =>
        typeof message.content === 'string'
            ? []
            : message.content.flatMap((block: LlmContentBlock): string[] =>
                  block.kind === 'tool_result' && !block.isError ? [block.content] : []
              )
    );
}

describe('assistant chat: ferramentas de leitura no app', () => {
    const publisher: CapturingPublisher = new CapturingPublisher();
    let harness: AllocationHarness;
    let llm: MockLlmDriver;
    let dataset: SpendingDataset;
    let assetIds: Record<string, string>;
    let cursor: number = 0;
    let requests: LlmDriverCall[] = [];

    beforeAll(async () => {
        process.env['LLM_REPEAT_LIMIT'] = '1000';
        Object.assign(process.env, HOSTED_ENV);
        harness = await AllocationHarness.start('assistant_chat_tools', publisher);
        await seedUsdRate(harness);
        assetIds = await seedPrototypeAssets(harness);
        dataset = new SpendingDatasetService().build(TODAY);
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

    async function premium(label: string, withConsent: boolean = true): Promise<Account> {
        const account: Account = await harness.signUp(label);
        const contracts: PlanContractService = harness.app.get(PlanContractService, { strict: false });
        await harness.inCompany(account.company.id, async () => {
            await contracts.open('premium', { startsAt: new Date(), subscriptionId: crypto.randomUUID() });
        });
        if (withConsent) {
            await harness.call(account.token, 'PUT', '/ai/consent', { noticeVersion: 1, source: 'summary_card' });
        }
        return account;
    }

    async function createTitle(account: Account, overrides: Record<string, unknown>): Promise<void> {
        const response = await harness.call(account.token, 'POST', '/fixed-income/titles', {
            kind: 'cdb',
            name: 'CDB',
            indexer: 'prefixed',
            rateBps: 1100,
            appliedMinor: 5_000_000,
            appliedAt: addDays(TODAY, -60),
            maturityDate: addDays(TODAY, 120),
            ...overrides
        });
        expect(response.status).toBe(201);
    }

    async function loadSpending(owner: Account): Promise<void> {
        const accounts: FinancialAccountService = harness.app.get(FinancialAccountService, { strict: false });
        const ingestion: TransactionIngestionService = harness.app.get(TransactionIngestionService, { strict: false });
        for (const spec of dataset.accounts) {
            const created = await harness.inCompany(owner.company.id, async () =>
                accounts.upsertProviderAccount({
                    provider: 'pluggy',
                    externalId: `acc-${spec.key}`,
                    kind: spec.kind,
                    name: spec.name,
                    institutionName: spec.institutionName,
                    numberLast4: spec.numberLast4,
                    currency: spec.currency
                })
            );
            const items: IncomingTransaction[] = dataset.transactions
                .filter((transaction) => transaction.accountKey === spec.key)
                .map((transaction) => ({
                    externalId: `pluggy:${transaction.key}`,
                    date: transaction.date,
                    amountMinor: transaction.amountMinor,
                    currency: 'BRL',
                    description: transaction.description,
                    counterpartyName: transaction.counterpartyName,
                    counterpartyDocument: transaction.counterpartyDocument,
                    providerCategoryId: transaction.providerCategoryId
                }));
            await harness.inCompany(owner.company.id, async () =>
                ingestion.ingest({ accountId: created.id, source: 'pluggy', importId: null, items })
            );
        }
    }

    async function richAccount(label: string): Promise<Account> {
        const account: Account = await premium(label);
        await addPrototypePositions(harness, account, assetIds);
        await createTitle(account, { issuerId: 'itau-unibanco', name: POISON_TITLE });
        await createTitle(account, { kind: 'lci', name: POISON_TITLE_EMAIL, maturityDate: addDays(TODAY, 200) });
        await loadSpending(account);
        return account;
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

    async function askWithTools(
        account: Account,
        text: string,
        tools: readonly LlmToolUse[],
        screenPath: string = '/net-worth'
    ): Promise<StartedBody> {
        llm.enqueue({ text: '', toolUses: tools });
        llm.enqueue('Sua carteira segue distribuída entre emissores e vencimentos.');
        const started = await harness.call<StartedBody>(account.token, 'POST', '/assistant/turns', { text, screen: { path: screenPath } });
        expect(started.status).toBe(202);
        await drain(account);
        return started.body;
    }

    async function turn(account: Account, id: string): Promise<TurnBody> {
        return (await harness.call<TurnBody>(account.token, 'GET', `/assistant/turns/${id}`)).body;
    }

    async function sentOf(account: Account, id: string): Promise<{ status: number; body: SentBody }> {
        return harness.call<SentBody>(account.token, 'GET', `/assistant/turns/${id}/sent`);
    }

    function toolNamesOf(call: LlmDriverCall): string[] {
        return (call.request.tools ?? []).map((tool) => tool.name).sort();
    }

    it('modo help só oferece as ferramentas de ajuda; modo ai oferece as de leitura, sem agenda nem lembrete', async () => {
        const free: Account = await harness.signUp('tools-free');
        const withoutConsent: Account = await premium('tools-no-consent', false);
        const withConsent: Account = await premium('tools-consent');

        await askWithTools(free, 'como vejo meus números?', [toolUse('help_search', { query: 'números' })]);
        const freeTools: string[] = toolNamesOf(requests[0] as LlmDriverCall);
        requests = [];
        await askWithTools(withoutConsent, 'como vejo meus números?', [toolUse('help_search', { query: 'números' })]);
        const withoutTools: string[] = toolNamesOf(requests[0] as LlmDriverCall);
        requests = [];
        await askWithTools(withConsent, 'como vejo meus números?', [toolUse('help_search', { query: 'números' })]);
        const withTools: string[] = toolNamesOf(requests[0] as LlmDriverCall);

        expect(freeTools).toEqual(['data_locked', 'help_search', 'study_search', 'where_is']);
        expect(withoutTools).toEqual(['data_locked', 'help_search', 'study_search', 'where_is']);
        expect(withTools).toEqual([...READ_TOOLS, ...OWNER_ACTION_TOOLS].sort());
    });

    it('turno em ai: concentração e vencimentos vão ao modelo, o aviso de investimento sai, e sent é o que a requisição levou', async () => {
        const owner: Account = await richAccount('tools-sent');

        const started: StartedBody = await askWithTools(
            owner,
            'como está minha concentração e o que vence?',
            [
                toolUse('concentration_overview'),
                toolUse('fixed_income_maturities', { months: 12 }),
                toolUse('portfolio_overview'),
                toolUse('spending_month_summary', { month: dataset.closedMonth })
            ],
            '/spending/cuts'
        );

        const answered: TurnBody = await turn(owner, started.turnId);
        expect(answered).toMatchObject({ status: 'done', answer: { source: 'ai', sentAvailable: true } });
        expect(answered.answer?.notice).toContain('Isto não é uma recomendação');
        const sent = await sentOf(owner, started.turnId);
        expect(sent.status).toBe(200);
        expect(sent.body.sent.map((item) => item.tool)).toEqual([
            'concentration_overview',
            'fixed_income_maturities',
            'portfolio_overview',
            'spending_month_summary'
        ]);
        const finalRequest: LlmDriverCall = requests.at(-1) as LlmDriverCall;
        expect(sent.body.sent.map((item) => JSON.stringify(item.payload))).toEqual(resultsOf(finalRequest.request));
        const concentration = sent.body.sent[0]?.payload as { por_emissor: { emissor: string }[] };
        expect(concentration.por_emissor.map((row) => row.emissor)).toContain('Itaú Unibanco');
        const maturities = sent.body.sent[1]?.payload as { por_tipo: { tipo: string }[] };
        expect(maturities.por_tipo.map((row) => row.tipo)).toEqual(['cdb', 'lci']);
        expect(JSON.stringify(finalRequest.request.system)).toContain('A pessoa está em Onde cortar');
    });

    it('indicadores de mercado: só no modo ai, com a data de referência e a fonte, e o aviso de investimento', async () => {
        const owner: Account = await richAccount('tools-benchmarks');
        const sync: IndexSyncApplication = harness.app.get(IndexSyncApplication, { strict: false });
        for (const series of ['cdi_daily', 'ipca_monthly', 'selic_target_daily'] as const) {
            await sync.syncWindow({ series, from: addDays(TODAY, -800), to: TODAY });
        }
        await harness.app.get(MarketIndexSyncService, { strict: false }).syncAll();

        const started: StartedBody = await askWithTools(owner, 'quanto rendeu o CDI em 12 meses?', [
            toolUse('market_benchmarks', { windows: ['m1', 'm12', 'ytd'] })
        ]);

        const answered: TurnBody = await turn(owner, started.turnId);
        expect(answered).toMatchObject({ status: 'done', answer: { source: 'ai', sentAvailable: true } });
        expect(answered.answer?.notice).toContain('Isto não é uma recomendação');
        const sent = await sentOf(owner, started.turnId);
        const payload = sent.body.sent[0]?.payload as {
            referencia: string;
            cdi: { fonte: string; ate: string; atrasado: boolean; acumulado: { periodo: string }[] };
            selic_meta: { valor: string };
            ibovespa: { status: string; fonte: string };
        };
        expect(sent.body.sent.map((item) => item.tool)).toEqual(['market_benchmarks']);
        expect(payload.referencia).toBe(TODAY);
        expect(payload.cdi).toMatchObject({ fonte: 'Banco Central, série 12', atrasado: false });
        expect(payload.cdi.acumulado.map((item) => item.periodo)).toEqual(['1 mês', '12 meses', 'no ano']);
        expect(payload.selic_meta.valor).toBe('13,75%');
        expect(payload.ibovespa).toMatchObject({ status: 'ok', fonte: 'brapi' });
    });

    it('pesquisa de ativo e renda fixa contra os indicadores: só no modo ai, com chave curta e sem nome de emissor nem uuid, e o aviso de investimento', async () => {
        const owner: Account = await richAccount('tools-research');
        const sync: IndexSyncApplication = harness.app.get(IndexSyncApplication, { strict: false });
        for (const series of ['cdi_daily', 'ipca_monthly'] as const) {
            await sync.syncWindow({ series, from: addDays(TODAY, -800), to: TODAY });
        }

        const started: StartedBody = await askWithTools(owner, 'o CDB que tenho ganha da inflação? e o que é PETR4?', [
            toolUse('asset_lookup', { query: 'PETR4' }),
            toolUse('fixed_income_vs_benchmark', {}),
            toolUse('fixed_income_vs_benchmark', { holdingKey: 'rf1' }),
            toolUse('fund_performance', { fundId: '00000000000000' })
        ]);

        const answered: TurnBody = await turn(owner, started.turnId);
        expect(answered).toMatchObject({ status: 'done', answer: { source: 'ai', sentAvailable: true } });
        expect(answered.answer?.notice).toContain('Isto não é uma recomendação');
        const sent = await sentOf(owner, started.turnId);
        expect(sent.body.sent.map((item) => item.tool)).toEqual([
            'asset_lookup',
            'fixed_income_vs_benchmark',
            'fixed_income_vs_benchmark',
            'fund_performance'
        ]);
        const lookup = sent.body.sent[0]?.payload as { ativos: { ticker: string; cotacao: { data: string } | null }[] };
        const listed = sent.body.sent[1]?.payload as { status: string; titulos: { chave: string }[] };
        const chosen = sent.body.sent[2]?.payload as { status: string; titulos: { chave: string; ganha_da_inflacao: boolean | null }[] };
        expect(lookup.ativos[0]).toMatchObject({ ticker: 'PETR4', cotacao: { data: TODAY } });
        expect(listed.status).toBe('escolha_um_titulo');
        expect(listed.titulos.map((title) => title.chave)).toEqual(['rf1', 'rf2']);
        expect(chosen).toMatchObject({ status: 'ok', titulos: [{ chave: 'rf1' }] });
        expect(sent.body.sent[3]?.payload).toMatchObject({ status: 'fundo_nao_encontrado' });
        const payloads: string = JSON.stringify(sent.body.sent);
        expect(POISON_UUID_PATTERN.test(payloads)).toBe(false);
        expect(payloads).not.toContain(POISON_TITLE);
        expect(payloads).not.toContain('Itaú');
    });

    it('fixtures envenenadas (nome de título, e-mail, descrição, contraparte, uuid, ativo) não aparecem em requisição nenhuma', async () => {
        const owner: Account = await richAccount('tools-poison');
        const other: Account = await richAccount('tools-poison-other');
        await createTitle(other, { name: POISON_OTHER_COMPANY, issuerId: 'bradesco' });

        await askWithTools(owner, 'resumo geral dos meus números', [
            toolUse('concentration_overview'),
            toolUse('fixed_income_maturities'),
            toolUse('portfolio_overview'),
            toolUse('contribution_suggestion', { amountMinor: 500_000 }),
            toolUse('spending_cuts'),
            toolUse('list_categories')
        ]);

        const everything: string = requests.map((call: LlmDriverCall): string => JSON.stringify(call.request)).join('\n');
        const descriptions: string[] = dataset.transactions.flatMap((transaction) => [
            transaction.description,
            transaction.counterpartyName ?? '',
            transaction.counterpartyDocument ?? ''
        ]);
        const symbols: string[] = Object.keys(assetIds).filter((symbol: string): boolean => symbol.length >= 4);
        const poison: string[] = [
            POISON_TITLE,
            'Joao da Silva',
            POISON_TITLE_EMAIL,
            'maria@example.test',
            POISON_OTHER_COMPANY,
            ...descriptions.filter((value: string): boolean => value.length >= 6),
            ...symbols
        ];
        expect(requests.length).toBeGreaterThan(1);
        poison.forEach((value: string): void => {
            expect(everything, value).not.toContain(value);
        });
        const payloads: string = resultsOf((requests.at(-1) as LlmDriverCall).request).join('\n');
        expect(POISON_UUID_PATTERN.test(payloads)).toBe(false);
        expect(payloads).not.toContain('Bradesco');
    });

    it('Aprender e copiloto explicam a base por emissor quando ainda há um título vencido na carteira', async () => {
        const owner: Account = await premium('tools-study-issuer');
        await createTitle(owner, { issuerId: 'bradesco', appliedMinor: 90_000, rateBps: 0, maturityDate: addDays(TODAY, -1) });
        await createTitle(owner, { issuerId: 'itau-unibanco', appliedMinor: 10_000, rateBps: 0, maturityDate: addDays(TODAY, 500) });
        const reason: string = 'Itaú Unibanco concentra 100% do que você tem investido, sem contar títulos vencidos.';

        expect((await harness.call(owner.token, 'GET', '/study/suggestions')).body).toMatchObject({
            items: expect.arrayContaining([expect.objectContaining({ trigger: 'issuer_concentration', reason })])
        });
        const started: StartedBody = await askWithTools(owner, 'como está minha concentração e o que estudar?', [
            toolUse('portfolio_overview'),
            toolUse('concentration_overview'),
            toolUse('study_for_me')
        ]);
        expect((await sentOf(owner, started.turnId)).body.sent).toMatchObject([
            { tool: 'portfolio_overview', payload: { total: 'R$ 1.000' } },
            { tool: 'concentration_overview', payload: { total: 'R$ 100', por_emissor: [{ emissor: 'Itaú Unibanco', pct: '100%' }] } },
            { tool: 'study_for_me', payload: { sugestoes: expect.arrayContaining([expect.objectContaining({ motivo: reason })]) } }
        ]);
    });

    it('estudo no modo ai: study_search e study_for_me levam o link interno, sem a URL da fonte nem o nome do título, e a pergunta conta na cota', async () => {
        const owner: Account = await richAccount('tools-study');
        llm.enqueue({ text: '', toolUses: [toolUse('study_search', { query: 'FGC' }), toolUse('study_for_me')] });
        llm.enqueue(
            'O FGC cobre parte do que você tem em títulos bancários. Veja [Fundo Garantidor de Créditos (FGC)](/learn/b3-fgc) em [Aprender](/learn).'
        );
        const started = await harness.call<StartedBody>(owner.token, 'POST', '/assistant/turns', { text: 'quero entender o FGC' });
        expect(started.status).toBe(202);
        await drain(owner);

        const answered: TurnBody = await turn(owner, started.body.turnId);
        expect(answered).toMatchObject({ status: 'done', answer: { source: 'ai', sentAvailable: true } });
        expect(answered.answer?.text).toContain('[Fundo Garantidor de Créditos (FGC)](/learn/b3-fgc)');
        const sent = await sentOf(owner, started.body.turnId);
        expect(sent.body.sent.map((item) => item.tool)).toEqual(['study_search', 'study_for_me']);
        const search = sent.body.sent[0]?.payload as { materiais: { link: string; fonte: string }[] };
        const forMe = sent.body.sent[1]?.payload as { sugestoes: { motivo: string; link: string }[] };
        expect(search.materiais[0]).toMatchObject({ link: '/learn/b3-fgc', fonte: 'Bora Investir, da B3' });
        expect(forMe.sugestoes.length).toBeGreaterThan(0);
        expect(forMe.sugestoes.every((item) => item.link.startsWith('/learn/'))).toBe(true);
        expect(forMe.sugestoes.map((item) => item.motivo)).toContain(
            `Um título de renda fixa da carteira vence em ${new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${addDays(TODAY, 120)}T00:00:00Z`))}.`
        );
        const everything: string = requests.map((call: LlmDriverCall): string => JSON.stringify(call.request)).join('\n');
        expect(everything).not.toContain('https://');
        expect(everything).not.toContain(POISON_TITLE);
        expect(everything).not.toContain('maria@example.test');
        const used = await harness.pg.query<{ feature: string }>('SELECT "feature" FROM "PaidUsageEntries" WHERE "companyId" = $1', [
            owner.company.id
        ]);
        expect(used.rows.length).toBeGreaterThan(0);
        expect(new Set(used.rows.map((row) => row.feature))).toEqual(new Set(['ai']));
    });

    it('estudo: um /learn/<id> que a ferramenta não devolveu não chega à pessoa', async () => {
        const owner: Account = await premium('tools-study-guard');
        llm.enqueue({ text: '', toolUses: [toolUse('study_search', { query: 'FGC' })] });
        llm.enqueue('Veja [Material](/learn/inventado).');
        llm.enqueue('Veja [Material](https://borainvestir.b3.com.br/glossario/fundo-garantidor-de-credito-fgc/).');
        const started = await harness.call<StartedBody>(owner.token, 'POST', '/assistant/turns', { text: 'quero entender o FGC' });
        await drain(owner);

        const answered: TurnBody = await turn(owner, started.body.turnId);
        expect(answered.status).toBe('done');
        expect(answered.answer?.text).not.toContain('/learn/inventado');
        expect(answered.answer?.text).not.toContain('https://');
    });

    it('desligar a permissão no meio da conversa: o sent é apagado e o próximo turno volta a help, sem ferramenta de número', async () => {
        const owner: Account = await richAccount('tools-revoke');
        const first: StartedBody = await askWithTools(owner, 'como está minha carteira?', [toolUse('portfolio_overview')]);
        expect((await sentOf(owner, first.turnId)).body.sent).toHaveLength(1);

        const revoked = await harness.call(owner.token, 'DELETE', '/ai/consent');
        expect(revoked.status).toBe(204);

        expect((await sentOf(owner, first.turnId)).body.sent).toEqual([]);
        expect((await turn(owner, first.turnId)).answer?.sentAvailable).toBe(false);
        requests = [];
        const second: StartedBody = await askWithTools(owner, 'e agora?', [toolUse('help_search', { query: 'carteira' })]);
        expect((await turn(owner, second.turnId)).answer?.source).toBe('help');
        expect(toolNamesOf(requests[0] as LlmDriverCall)).toEqual(['data_locked', 'help_search', 'study_search', 'where_is']);
        const features = await harness.pg.query<{ feature: string }>(
            'SELECT DISTINCT "feature" FROM "LlmCalls" WHERE "companyId" = $1 ORDER BY "feature"',
            [owner.company.id]
        );
        expect(features.rows.map((row) => row.feature)).toEqual(['ai', 'help']);
    });

    it('duas companies: o sent é só de quem perguntou, e as ferramentas leem só a própria conta', async () => {
        const owner: Account = await richAccount('tools-tenant-a');
        const other: Account = await premium('tools-tenant-b');
        await createTitle(other, { name: 'CDB B', issuerId: 'bradesco', maturityDate: addDays(TODAY, 90) });
        const started: StartedBody = await askWithTools(owner, 'concentração?', [toolUse('concentration_overview')]);
        const otherStarted: StartedBody = await askWithTools(other, 'concentração?', [toolUse('concentration_overview')]);

        const foreign = await sentOf(other, started.turnId);
        const own = await sentOf(other, otherStarted.turnId);

        expect(foreign.status).toBe(404);
        const issuers: string[] = (own.body.sent[0]?.payload as { por_emissor: { emissor: string }[] }).por_emissor.map(
            (row) => row.emissor
        );
        expect(issuers).toEqual(['Bradesco']);
        const mine: string[] = (
            (await sentOf(owner, started.turnId)).body.sent[0]?.payload as { por_emissor: { emissor: string }[] }
        ).por_emissor.map((row) => row.emissor);
        expect(mine).not.toContain('Bradesco');
    });

    it('patrimônio líquido: net_worth_overview devolve os mesmos totais de GET /net-worth, sem o nome livre do item, e está no app e no WhatsApp', async () => {
        const owner: Account = await premium('tools-net-worth');
        await addPrototypePositions(harness, owner, assetIds);
        const items: Record<string, unknown>[] = [
            { kind: 'real_estate', valueMinor: 40_000_000, name: POISON_ITEM_NAME },
            { kind: 'fgts', valueMinor: 3_800_000 },
            { kind: 'mortgage', valueMinor: 25_000_000 }
        ];
        for (const body of items) {
            expect((await harness.call(owner.token, 'POST', '/net-worth/items', body)).status).toBe(201);
        }
        const page: NetWorthBody = (await harness.call<NetWorthBody>(owner.token, 'GET', '/net-worth')).body;

        const started: StartedBody = await askWithTools(owner, 'quanto eu tenho?', [toolUse('net_worth_overview')], '/net-worth');

        expect((await turn(owner, started.turnId)).answer?.notice).toBeNull();
        const sent = await sentOf(owner, started.turnId);
        expect(sent.body.sent.map((item) => item.tool)).toEqual(['net_worth_overview']);
        const payload = sent.body.sent[0]?.payload as NetWorthPayload;
        const money = (minor: number): string => moneyText(minor, page.baseCurrency, 'pt-BR');
        expect(page.netMinor).toBe(page.investments.valueMinor + page.assetsMinor - page.debtsMinor);
        expect(payload).toMatchObject({
            patrimonio_liquido: money(page.netMinor),
            bens_informados: money(page.assetsMinor),
            o_que_deve: money(page.debtsMinor),
            total_investido: money(page.investments.valueMinor),
            o_que_tem: money(page.investments.valueMinor + page.assetsMinor),
            sem_itens: false,
            onde_informar: { link: '/net-worth' }
        });
        expect(payload.itens.map((item) => [item.tipo, item.lado, item.estimado])).toEqual([
            ['FGTS', 'tem', false],
            ['Imóvel', 'tem', false],
            ['Financiamento do imóvel', 'deve', false]
        ]);
        const everything: string = requests.map((call: LlmDriverCall): string => JSON.stringify(call.request)).join('\n');
        expect(everything).not.toContain(POISON_ITEM_NAME);
        expect(everything).not.toContain('Joao da Silva');
        expect(POISON_UUID_PATTERN.test(resultsOf((requests.at(-1) as LlmDriverCall).request).join('\n'))).toBe(false);

        const registry: AskVeraToolRegistry = harness.app.get(AskVeraToolRegistry, { strict: false });
        const whatsapp: readonly AskVeraToolPort[] = await harness.inCompany(owner.company.id, async () =>
            registry.available(WHATSAPP_CHANNEL_TOOLS, { channel: 'whatsapp', feature: 'whatsapp' })
        );
        expect(whatsapp.map((tool: AskVeraToolPort): string => tool.name)).toContain('net_worth_overview');
    });

    it('patrimônio sem itens: diz sem_itens, com o total investido e a página para informar', async () => {
        const owner: Account = await premium('tools-net-worth-empty');
        await addPrototypePositions(harness, owner, assetIds);
        const page: NetWorthBody = (await harness.call<NetWorthBody>(owner.token, 'GET', '/net-worth')).body;

        const started: StartedBody = await askWithTools(owner, 'qual o meu patrimônio?', [toolUse('net_worth_overview')]);

        const payload = (await sentOf(owner, started.turnId)).body.sent[0]?.payload as NetWorthPayload;
        expect(payload).toMatchObject({
            sem_itens: true,
            itens: [],
            total_investido: moneyText(page.investments.valueMinor, page.baseCurrency, 'pt-BR'),
            patrimonio_liquido: moneyText(page.netMinor, page.baseCurrency, 'pt-BR'),
            onde_informar: { link: '/net-worth' }
        });
    });

    async function askSustain(account: Account, text: string): Promise<TurnBody> {
        llm.enqueue({ text: '', toolUses: [toolUse('self_sustain')] });
        const started = await harness.call<StartedBody>(account.token, 'POST', '/assistant/turns', {
            text,
            screen: { path: '/net-worth' }
        });
        expect(started.status).toBe(202);
        await drain(account);
        return turn(account, started.body.turnId);
    }

    async function sustainTextOf(account: Account): Promise<string> {
        const response = await harness.call<Sustain & { projection: SustainProjection }>(account.token, 'GET', '/sustain');
        expect(response.status).toBe(200);
        return harness.app.get(SustainTextService, { strict: false }).answer(response.body, response.body.projection, 'pt-BR');
    }

    it('sustento: a resposta sai pronta do mesmo cálculo do GET /sustain, sem segunda chamada ao modelo, e conta na cota de IA', async () => {
        const owner: Account = await richAccount('tools-sustain');
        const sustain = await harness.call<Sustain>(owner.token, 'GET', '/sustain');
        expect(sustain.body.state).toBe('ready');

        const answered: TurnBody = await askSustain(owner, 'quanto falta para eu viver de renda?');

        const text: string = answered.answer?.text ?? '';
        expect(answered.status).toBe('done');
        expect(text).toBe(await sustainTextOf(owner));
        expect(text).toContain(`${String(Math.floor((sustain.body.coverage?.totalBps ?? 0) / 100))}%`);
        expect(text).toContain('Estimativa em dinheiro de hoje, com 4% ao ano acima da inflação');
        expect(forbiddenTermIn(text)).toBe(false);
        expect(requests).toHaveLength(1);
        const calls = await harness.pg.query<{ feature: string }>('SELECT "feature" FROM "LlmCalls" WHERE "companyId" = $1', [
            owner.company.id
        ]);
        expect(calls.rows.map((row) => row.feature)).toEqual(['ai']);
    });

    it('sustento com Investimentos desligado não revela a carteira; em outra moeda base, só diz que a conta é em reais', async () => {
        const owner: Account = await richAccount('tools-sustain-modules');
        const portfolioTotal: number = (await harness.call<Sustain>(owner.token, 'GET', '/sustain')).body.portfolio?.totalMinor ?? 0;
        expect((await harness.call(owner.token, 'PATCH', '/account/modules', { portfolio: false })).status).toBe(200);

        const spendingOnly: string = (await askSustain(owner, 'meus dividendos pagam minhas contas?')).answer?.text ?? '';

        expect(spendingOnly).toBe(await sustainTextOf(owner));
        expect(spendingOnly).toContain('Se você ligar os Investimentos');
        expect(spendingOnly).not.toMatch(/\d+%/);
        expect(spendingOnly).not.toContain(new Intl.NumberFormat('pt-BR').format(Math.floor(portfolioTotal / 100)));
        expect((await harness.call(owner.token, 'PATCH', '/account/modules', { portfolio: true })).status).toBe(200);
        expect((await harness.call(owner.token, 'PUT', '/allocation/settings', { baseCurrency: 'USD' })).status).toBe(200);

        const usd: string = (await askSustain(owner, 'quando meus investimentos vão pagar meus gastos?')).answer?.text ?? '';

        expect(usd).toBe('A conta do sustento só existe para carteira em reais, por enquanto.');
    });

    it('turno em help devolve sent vazio', async () => {
        const free: Account = await harness.signUp('tools-help-sent');
        const started: StartedBody = await askWithTools(free, 'onde vejo meus gastos?', [toolUse('where_is', { topic: 'gastos' })]);

        const sent = await sentOf(free, started.turnId);

        expect(sent.status).toBe(200);
        expect(sent.body).toEqual({ sent: [] });
    });
});
