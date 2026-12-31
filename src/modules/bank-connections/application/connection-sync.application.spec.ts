import { describe, expect, it, vi } from 'vitest';
import { ITEM_ITAU, ITEM_LOGIN_ERROR, ITEM_NUBANK, WEBHOOK_SENTINEL } from '../../../../test/support/bank-connections-fakes';
import { buildSyncFixture, COMPANY_ID, connectionOf, SyncFixture } from '../../../../test/support/bank-sync-fakes';
import { SpendingDatasetService } from '../../transactions/services/spending-dataset.service';
import { BankSyncRun, ITEM_IN_PROGRESS_RETRY_SECONDS, SYNC_ATTEMPTS, SYNC_BACKOFF_MS } from '../domain/bank-connections.types';
import { addDays } from '../domain/date-math';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoItemInProgressError, MalvoNotFoundError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoTransaction } from '../ports/malvo-client.port';

function seeded(items: string[] = [ITEM_NUBANK], overrides: Parameters<typeof buildSyncFixture>[1] = {}): SyncFixture {
    const fixture: SyncFixture = buildSyncFixture({}, overrides);
    for (const externalItemId of items) {
        fixture.seedConnection({ externalItemId });
    }
    return fixture;
}

function payloadOf(fixture: SyncFixture, index: number = 0, trigger: string = 'daily'): unknown {
    return { connectionId: connectionOf(fixture, index).id, companyId: COMPANY_ID, trigger };
}

function pending(id: string): MalvoTransaction {
    return {
        id,
        accountId: 'nubank-checking',
        date: '2026-10-01',
        description: 'PENDENTE',
        descriptionRaw: null,
        amount: -1,
        currencyCode: 'BRL',
        amountInAccountCurrency: null,
        status: 'PENDING',
        categoryId: null,
        paymentData: null,
        merchant: null,
        installmentNumber: null,
        installmentTotal: null
    };
}

function runsOf(fixture: SyncFixture): BankSyncRun[] {
    return fixture.runs.rows;
}

describe('ConnectionSyncApplication', () => {
    it('sincroniza contas com provider malvo e externalId malvo:<id>, e lançamentos com origem bank_connection', async () => {
        const fixture: SyncFixture = seeded();

        const directive = await fixture.syncApplication.handle(payloadOf(fixture));

        expect(directive).toEqual({ retryAfterSeconds: null, failure: null });
        expect([...fixture.financialAccounts.rows.keys()].sort()).toEqual(['malvo:nubank-card', 'malvo:nubank-checking']);
        expect(fixture.financialAccounts.rows.get('malvo:nubank-card')).toMatchObject({
            provider: 'malvo',
            externalId: 'malvo:nubank-card',
            kind: 'credit_card',
            numberLast4: '4321'
        });
        expect(fixture.ingestion.batches.every((batch) => batch.source === 'bank_connection')).toBe(true);
        const dataset = new SpendingDatasetService().build(fixture.today.value);
        const expected = dataset.transactions.filter((transaction) => transaction.accountKey.startsWith('nubank'));
        const received = new Map(fixture.ingestion.items().map((item) => [item.externalId, item.amountMinor]));
        expect(received.size).toBe(expected.length);
        for (const transaction of expected) {
            expect(received.get(`malvo:mock-${transaction.key}`)).toBe(transaction.amountMinor);
        }
        expect(runsOf(fixture)).toHaveLength(1);
        expect(runsOf(fixture)[0]).toMatchObject({
            trigger: 'daily',
            status: 'succeeded',
            accounts: 2,
            fetched: expected.length,
            inserted: expected.length,
            failureCode: null
        });
        expect(connectionOf(fixture)).toMatchObject({ lastSyncAt: expect.any(Date), lastSuccessAt: expect.any(Date) });
    });

    it('importa conta com mais de 500 lançamentos em múltiplas páginas sem repetir', async () => {
        const fixture: SyncFixture = buildSyncFixture();
        const itemId: string = crypto.randomUUID();
        const connection = fixture.seedConnection({ externalItemId: itemId });
        const total: number = 560;
        const rows: MalvoTransaction[] = Array.from({ length: total }, (_unused, index) => ({
            id: `big-${String(index)}`,
            accountId: 'big-checking',
            date: fixture.today.value,
            description: `COMPRA ${String(index)}`,
            descriptionRaw: null,
            amount: -10,
            currencyCode: 'BRL',
            amountInAccountCurrency: null,
            status: 'POSTED',
            categoryId: null,
            paymentData: null,
            merchant: null,
            installmentNumber: null,
            installmentTotal: null
        }));
        fixture.mockDriver.registerItem({
            id: itemId,
            clientUserId: connection.id,
            connectorName: 'Banco Grande',
            customAccounts: [
                {
                    id: 'big-checking',
                    type: 'BANK',
                    subtype: 'CHECKING_ACCOUNT',
                    name: 'Conta Grande',
                    marketingName: null,
                    number: '9999',
                    currencyCode: 'BRL'
                }
            ],
            customTransactions: { 'big-checking': rows }
        });

        await fixture.syncApplication.handle({ connectionId: connection.id, companyId: COMPANY_ID, trigger: 'initial' });

        expect(fixture.ingestion.batches.length).toBeGreaterThan(10);
        expect(fixture.ingestion.items()).toHaveLength(total);
        expect(new Set(fixture.ingestion.items().map((item) => item.externalId)).size).toBe(total);
        expect(runsOf(fixture)[0]).toMatchObject({ status: 'succeeded', fetched: total, inserted: total });
    });

    it('na segunda vez volta 45 dias, não insere nada novo e mantém uma execução por rodada', async () => {
        const fixture: SyncFixture = seeded();
        await fixture.syncApplication.handle(payloadOf(fixture));
        const listTransactions = vi.spyOn(fixture.client, 'listTransactions');

        await fixture.syncApplication.handle(payloadOf(fixture));

        expect(runsOf(fixture)).toHaveLength(2);
        expect(runsOf(fixture)[1]).toMatchObject({ status: 'succeeded', inserted: 0 });
        expect(listTransactions.mock.calls[0]?.[1]).toMatchObject({ from: addDays(fixture.today.value, -45), to: fixture.today.value });
    });

    it.each([
        ['diferente', '00000000-0000-4000-8000-00000000ffff'],
        ['ausente', null]
    ])('isolamento: clientUserId %s não importa nada, revoga a conexão e registra erro sem dado pessoal', async (_label, ownerId) => {
        const fixture: SyncFixture = buildSyncFixture();
        const connection = fixture.seedConnection({ externalItemId: ITEM_NUBANK }, ownerId);
        const listAccounts = vi.spyOn(fixture.client, 'listAccounts');
        const listTransactions = vi.spyOn(fixture.client, 'listTransactions');

        const directive = await fixture.syncApplication.handle({ connectionId: connection.id, companyId: COMPANY_ID, trigger: 'daily' });

        expect(directive).toEqual({ retryAfterSeconds: null, failure: null });
        expect(listAccounts).not.toHaveBeenCalled();
        expect(listTransactions).not.toHaveBeenCalled();
        expect(fixture.financialAccounts.rows.size).toBe(0);
        expect(fixture.ingestion.batches).toHaveLength(0);
        expect(connectionOf(fixture)).toMatchObject({ status: 'revoked', statusReason: 'item_owner_mismatch', lastSuccessAt: null });
        expect(runsOf(fixture)[0]).toMatchObject({ status: 'failed', failureCode: 'item_owner_mismatch' });
        const logged: string = JSON.stringify(fixture.logEntries);
        expect(logged).toContain('item_owner_mismatch');
        expect(logged).not.toContain(ITEM_NUBANK);
        if (ownerId !== null) {
            expect(logged).not.toContain(ownerId);
        }
    });

    it.each(['CREATING', 'UPDATING', 'LOGIN_IN_PROGRESS'])(
        'item em %s não conclui a importação e pede nova tentativa com espera e limite',
        async (providerStatus) => {
            const fixture: SyncFixture = buildSyncFixture();
            const itemId: string = crypto.randomUUID();
            const connection = fixture.seedConnection({ externalItemId: itemId });
            fixture.mockDriver.registerItem({
                id: itemId,
                clientUserId: connection.id,
                status: providerStatus,
                executionStatus: 'CREATED'
            });
            const listAccounts = vi.spyOn(fixture.client, 'listAccounts');

            const directive = await fixture.syncApplication.handle({
                connectionId: connection.id,
                companyId: COMPANY_ID,
                trigger: 'initial'
            });

            expect(listAccounts).not.toHaveBeenCalled();
            expect(fixture.ingestion.batches).toHaveLength(0);
            expect(directive.retryAfterSeconds).toBe(ITEM_IN_PROGRESS_RETRY_SECONDS);
            expect((SYNC_ATTEMPTS - 1) * ITEM_IN_PROGRESS_RETRY_SECONDS).toBeGreaterThanOrEqual(600);
            expect(SYNC_BACKOFF_MS).toBe(60_000);
            expect(directive.failure).toBeInstanceOf(MalvoItemInProgressError);
            expect(runsOf(fixture)[0]).toMatchObject({ status: 'failed', failureCode: 'item_in_progress' });
            expect(connectionOf(fixture)).toMatchObject({ status: 'active', providerStatus, lastSuccessAt: null });
        }
    );

    it('falha de autenticação na Malvo é da instalação: não altera conexões nem lastSyncAt, tenta de novo e registra erro', async () => {
        const fixture: SyncFixture = seeded([ITEM_NUBANK, ITEM_ITAU]);
        const before = structuredClone(fixture.connections.rows);
        const authError: MalvoAuthRejectedError = new MalvoAuthRejectedError();
        vi.spyOn(fixture.client, 'authenticate').mockRejectedValue(authError);

        const directive = await fixture.syncApplication.handle(payloadOf(fixture));

        expect(directive).toEqual({ retryAfterSeconds: null, failure: authError });
        expect(fixture.connections.rows).toEqual(before);
        expect(runsOf(fixture)[0]).toMatchObject({ status: 'failed', failureCode: 'provider_auth_failed' });
        expect(JSON.stringify(fixture.logEntries)).toContain('provider_auth_failed');
    });

    it('401/403 em getItem ou em listAccounts/listTransactions com Item UPDATED mantém a conexão ativa sem alterar lastSyncAt', async () => {
        const calls: ('getItem' | 'listAccounts' | 'listTransactions')[] = ['getItem', 'listAccounts', 'listTransactions'];
        for (const call of calls) {
            const fixture: SyncFixture = seeded([ITEM_NUBANK, ITEM_ITAU]);
            const before = structuredClone(fixture.connections.rows);
            vi.spyOn(fixture.client, call).mockRejectedValue(new MalvoAuthRejectedError());

            const directive = await fixture.syncApplication.handle(payloadOf(fixture));

            expect(directive.failure).toBeInstanceOf(MalvoAuthRejectedError);
            if (call === 'getItem') {
                expect(fixture.connections.rows).toEqual(before);
            }
            expect(connectionOf(fixture)).toMatchObject({
                status: 'active',
                statusReason: null,
                lastSyncAt: null,
                lastSuccessAt: null
            });
            expect(fixture.connections.rows[1]).toEqual(before[1]);
            expect(runsOf(fixture)[0]).toMatchObject({ status: 'failed', failureCode: 'provider_auth_failed' });
        }
    });

    it('com Item lido em LOGIN_ERROR e 401 em listAccounts, grava needs_attention da leitura do Item sem alterar lastSyncAt', async () => {
        const fixture: SyncFixture = seeded([ITEM_NUBANK, ITEM_ITAU]);
        const connection = connectionOf(fixture);
        const secondBefore = structuredClone(fixture.connections.rows[1]);
        vi.spyOn(fixture.client, 'getItem').mockResolvedValue({
            id: ITEM_NUBANK,
            clientUserId: connection.id,
            status: 'LOGIN_ERROR',
            executionStatus: 'LOGIN_ERROR',
            connectorName: 'Nubank',
            institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
            lastUpdatedAt: new Date(),
            consentExpiresAt: null
        });
        vi.spyOn(fixture.client, 'listAccounts').mockRejectedValue(new MalvoAuthRejectedError());

        const directive = await fixture.syncApplication.handle(payloadOf(fixture));

        expect(directive.failure).toBeInstanceOf(MalvoAuthRejectedError);
        expect(connectionOf(fixture)).toMatchObject({
            status: 'needs_attention',
            statusReason: 'login_error',
            providerStatus: 'LOGIN_ERROR',
            lastSyncAt: null,
            lastSuccessAt: null
        });
        expect(fixture.connections.rows[1]).toEqual(secondBefore);
        expect(runsOf(fixture)[0]).toMatchObject({ status: 'failed', failureCode: 'provider_auth_failed' });
    });

    it('401 em leitura com sessão em cache reautentica uma vez e segue sem erro', async () => {
        const fixture: SyncFixture = seeded();
        await fixture.syncApplication.handle(payloadOf(fixture));
        const authenticate = vi.spyOn(fixture.client, 'authenticate').mockResolvedValue(new MalvoSession('fresh-key'));
        const originalGetItem = fixture.client.getItem.bind(fixture.client);
        vi.spyOn(fixture.client, 'getItem').mockRejectedValueOnce(new MalvoAuthRejectedError()).mockImplementation(originalGetItem);

        const directive = await fixture.syncApplication.handle(payloadOf(fixture));

        expect(directive).toEqual({ retryAfterSeconds: null, failure: null });
        expect(authenticate).toHaveBeenCalledTimes(1);
        expect(runsOf(fixture)[1]).toMatchObject({ status: 'succeeded' });
    });

    it('ignora conexão legada da Pluggy, gatilho legado credentials_rotated e driver off sem efeito nem erro', async () => {
        const fixture: SyncFixture = buildSyncFixture();
        const legacy = fixture.connections.seed({ provider: 'pluggy', externalItemId: ITEM_NUBANK });
        const malvo = fixture.seedConnection({ externalItemId: ITEM_ITAU });
        const authenticate = vi.spyOn(fixture.client, 'authenticate');

        expect(await fixture.syncApplication.handle({ connectionId: legacy.id, companyId: COMPANY_ID, trigger: 'daily' })).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
        expect(
            await fixture.syncApplication.handle({ connectionId: malvo.id, companyId: COMPANY_ID, trigger: 'credentials_rotated' })
        ).toEqual({ retryAfterSeconds: null, failure: null });
        fixture.syncApplication.ignoreLegacyJob('bank-connections.pluggy-item.created');

        const disabled: SyncFixture = buildSyncFixture({}, { MALVO_DRIVER: 'off' });
        const disabledConn = disabled.seedConnection({ externalItemId: ITEM_NUBANK });
        expect(await disabled.syncApplication.handle({ connectionId: disabledConn.id, companyId: COMPANY_ID, trigger: 'daily' })).toEqual({
            retryAfterSeconds: null,
            failure: null
        });

        expect(authenticate).not.toHaveBeenCalled();
        expect(runsOf(fixture)).toHaveLength(0);
        expect(runsOf(disabled)).toHaveLength(0);
        expect(JSON.stringify(fixture.logEntries)).toContain('legacy_provider');
        expect(JSON.stringify(fixture.logEntries)).toContain('legacy_trigger');
        expect(JSON.stringify(disabled.logEntries)).toContain('provider_disabled');
    });

    it('não executa quando o companyId do payload diverge do da conexão', async () => {
        const fixture: SyncFixture = seeded();
        const authenticate = vi.spyOn(fixture.client, 'authenticate');

        const directive = await fixture.syncApplication.handle({
            ...(payloadOf(fixture) as object),
            companyId: '00000000-0000-4000-8000-0000000000ff'
        });

        expect(directive.failure).toBeNull();
        expect(authenticate).not.toHaveBeenCalled();
        expect(runsOf(fixture)).toHaveLength(0);
        expect(JSON.stringify(fixture.logEntries)).toContain('company_mismatch');
    });

    it('descarta payload inválido, conexão inexistente e conexão revogada ou pausada sem efeito', async () => {
        const fixture: SyncFixture = seeded();
        const authenticate = vi.spyOn(fixture.client, 'authenticate');

        await fixture.syncApplication.handle({ connectionId: 'não-uuid' });
        await fixture.syncApplication.handle({ connectionId: crypto.randomUUID(), companyId: COMPANY_ID, trigger: 'daily' });
        fixture.connections.setStatus(connectionOf(fixture).id, 'paused');
        await fixture.syncApplication.handle(payloadOf(fixture));
        fixture.connections.setStatus(connectionOf(fixture).id, 'revoked');
        await fixture.syncApplication.handle(payloadOf(fixture));

        expect(authenticate).not.toHaveBeenCalled();
        expect(runsOf(fixture)).toHaveLength(0);
    });

    it('item que sumiu vira revoked/item_not_found e a execução termina', async () => {
        const fixture: SyncFixture = seeded();
        vi.spyOn(fixture.client, 'getItem').mockResolvedValue(null);

        await fixture.syncApplication.handle(payloadOf(fixture));

        expect(connectionOf(fixture)).toMatchObject({
            status: 'revoked',
            statusReason: 'item_not_found',
            lastSyncAt: expect.any(Date),
            lastSuccessAt: null
        });
        expect(runsOf(fixture)[0]).toMatchObject({ status: 'failed', failureCode: 'item_not_found' });
        expect(fixture.ingestion.batches).toHaveLength(0);
    });

    it('atualiza o estado da conexão a partir do item e preserva nome quando item omite', async () => {
        const fixture: SyncFixture = seeded([ITEM_LOGIN_ERROR]);
        const connection = connectionOf(fixture);
        vi.spyOn(fixture.client, 'getItem').mockResolvedValue({
            id: ITEM_LOGIN_ERROR,
            clientUserId: connection.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS',
            connectorName: 'Banco Novo',
            institutionLogoUrl: 'https://logos.example/connectors/banco-novo.png',
            lastUpdatedAt: new Date(),
            consentExpiresAt: new Date('2027-01-01T00:00:00Z')
        });

        await fixture.syncApplication.handle(payloadOf(fixture));

        expect(connectionOf(fixture)).toMatchObject({
            status: 'active',
            statusReason: null,
            providerStatus: 'UPDATED',
            connectorName: 'Banco Novo'
        });
        expect(runsOf(fixture)[0]).toMatchObject({ status: 'succeeded', accounts: 0 });
    });

    it('conta que falha dá partial e não avança o syncedThrough dela', async () => {
        const fixture: SyncFixture = seeded();
        fixture.ingestion.failForAccount = new Set(['account-malvo:nubank-card']);

        await fixture.syncApplication.handle(payloadOf(fixture));

        expect(runsOf(fixture)[0]).toMatchObject({ status: 'partial', failureCode: 'account_failed' });
        const byAccount = new Map(fixture.links.rows.map((link) => [link.externalAccountId, link.syncedThrough]));
        expect(byAccount.get('nubank-card')).toBeNull();
        expect(byAccount.get('nubank-checking')).not.toBeNull();
        expect(connectionOf(fixture).lastSuccessAt).not.toBeNull();
    });

    it('com todas as contas falhando devolve diretiva de retry (respeitando retryAfterSeconds); partial, succeeded, revoked e owner_mismatch seguem sem diretiva', async () => {
        const succeeded: SyncFixture = seeded();
        expect(await succeeded.syncApplication.handle(payloadOf(succeeded))).toEqual({ retryAfterSeconds: null, failure: null });

        const partial: SyncFixture = seeded();
        const originalPartialTx = partial.client.listTransactions.bind(partial.client);
        vi.spyOn(partial.client, 'listTransactions').mockImplementation(async (session, query) => {
            if (query.accountId === 'nubank-card') {
                throw new MalvoUnavailableError('server_error', 503, 20);
            }
            return originalPartialTx(session, query);
        });
        expect(await partial.syncApplication.handle(payloadOf(partial))).toEqual({ retryAfterSeconds: null, failure: null });
        expect(runsOf(partial)[0]).toMatchObject({ status: 'partial', failureCode: 'account_failed' });

        const allDown: SyncFixture = seeded();
        const error503: MalvoUnavailableError = new MalvoUnavailableError('server_error', 503, null);
        vi.spyOn(allDown.client, 'listTransactions').mockRejectedValue(error503);
        expect(await allDown.syncApplication.handle(payloadOf(allDown))).toEqual({ retryAfterSeconds: null, failure: error503 });
        expect(runsOf(allDown)[0]).toMatchObject({ status: 'failed', failureCode: 'account_failed' });
        expect(connectionOf(allDown).lastSuccessAt).toBeNull();

        const allDownWithRetry: SyncFixture = seeded();
        vi.spyOn(allDownWithRetry.client, 'listTransactions').mockImplementation((_session, query) =>
            Promise.reject(new MalvoUnavailableError('server_error', 503, query.accountId === 'nubank-card' ? 45 : 15))
        );
        const retryDirective = await allDownWithRetry.syncApplication.handle(payloadOf(allDownWithRetry));
        expect(retryDirective.retryAfterSeconds).toBe(45);
        expect(retryDirective.failure).toBeInstanceOf(MalvoUnavailableError);
        expect(runsOf(allDownWithRetry)[0]).toMatchObject({ status: 'failed', failureCode: 'account_failed' });

        const allAccountCreateFail: SyncFixture = seeded();
        allAccountCreateFail.financialAccounts.failFor = new Set(['malvo:nubank-card', 'malvo:nubank-checking']);
        const createFailDirective = await allAccountCreateFail.syncApplication.handle(payloadOf(allAccountCreateFail));
        expect(createFailDirective.retryAfterSeconds).toBeNull();
        expect(createFailDirective.failure).toBeInstanceOf(Error);
        expect(runsOf(allAccountCreateFail)[0]).toMatchObject({ status: 'failed', failureCode: 'account_failed' });

        const revoked: SyncFixture = seeded();
        vi.spyOn(revoked.client, 'getItem').mockResolvedValue(null);
        expect(await revoked.syncApplication.handle(payloadOf(revoked))).toEqual({ retryAfterSeconds: null, failure: null });

        const mismatch: SyncFixture = buildSyncFixture();
        const mismatchConn = mismatch.seedConnection({ externalItemId: ITEM_NUBANK }, '00000000-0000-4000-8000-00000000ffff');
        expect(await mismatch.syncApplication.handle({ connectionId: mismatchConn.id, companyId: COMPANY_ID, trigger: 'daily' })).toEqual({
            retryAfterSeconds: null,
            failure: null
        });

        const oneAccountFail: SyncFixture = seeded();
        oneAccountFail.financialAccounts.failFor = new Set(['malvo:nubank-card']);
        expect(await oneAccountFail.syncApplication.handle(payloadOf(oneAccountFail))).toEqual({ retryAfterSeconds: null, failure: null });
        expect(runsOf(oneAccountFail)[0]).toMatchObject({ status: 'partial', accounts: 1 });
    });

    it('corta cursor repetido e paginação que excede o limite sem entrar em laço', async () => {
        const repeated: SyncFixture = seeded();
        const listTransactions = vi.spyOn(repeated.client, 'listTransactions').mockResolvedValue({ items: [], next: 'mesmo-cursor' });

        await repeated.syncApplication.handle(payloadOf(repeated));

        expect(runsOf(repeated)[0]).toMatchObject({ status: 'failed', failureCode: 'account_failed' });
        expect(listTransactions).toHaveBeenCalledTimes(4);
        expect(repeated.links.rows.every((link) => link.syncedThrough === null)).toBe(true);

        const runaway: SyncFixture = seeded();
        let page: number = 0;
        vi.spyOn(runaway.client, 'listTransactions').mockImplementation(() => {
            page += 1;
            return Promise.resolve({ items: [], next: `cursor-${String(page)}` });
        });
        await runaway.syncApplication.handle(payloadOf(runaway));
        expect(runsOf(runaway)[0]).toMatchObject({ status: 'failed', failureCode: 'account_failed' });
    });

    it('429, indisponibilidade 5xx e erro inesperado devolvem diretiva de retry e registram a falha', async () => {
        const rateFixture: SyncFixture = seeded();
        const limited: MalvoUnavailableError = new MalvoUnavailableError('rate_limited', 429, 90);
        vi.spyOn(rateFixture.client, 'listAccounts').mockRejectedValue(limited);
        expect(await rateFixture.syncApplication.handle(payloadOf(rateFixture))).toEqual({ retryAfterSeconds: 90, failure: limited });
        expect(runsOf(rateFixture)[0]).toMatchObject({ status: 'failed', failureCode: 'rate_limited' });

        const txRateFixture: SyncFixture = seeded();
        vi.spyOn(txRateFixture.client, 'listTransactions').mockRejectedValue(new MalvoUnavailableError('rate_limited', 429, 30));
        expect((await txRateFixture.syncApplication.handle(payloadOf(txRateFixture))).retryAfterSeconds).toBe(30);
        expect(runsOf(txRateFixture)[0]).toMatchObject({ status: 'failed', failureCode: 'rate_limited' });

        const downFixture: SyncFixture = seeded();
        const down: MalvoUnavailableError = new MalvoUnavailableError('server_error', 503, null);
        vi.spyOn(downFixture.client, 'getItem').mockRejectedValue(down);
        expect(await downFixture.syncApplication.handle(payloadOf(downFixture))).toEqual({ retryAfterSeconds: null, failure: down });
        expect(runsOf(downFixture)[0]).toMatchObject({ status: 'failed', failureCode: 'provider_unavailable' });

        const boomFixture: SyncFixture = seeded();
        const boom: Error = new Error('boom');
        vi.spyOn(boomFixture.client, 'getItem').mockRejectedValue(boom);
        expect((await boomFixture.syncApplication.handle(payloadOf(boomFixture))).failure).toBe(boom);
        expect(runsOf(boomFixture)[0]).toMatchObject({ status: 'failed', failureCode: 'unexpected' });
    });

    it('ignora pendentes, registra métricas neutras e poda execuções além de 30', async () => {
        const fixture: SyncFixture = seeded();
        vi.spyOn(fixture.client, 'listTransactions').mockResolvedValue({ items: [pending('p1'), pending('p2')], next: null });
        const connection = connectionOf(fixture);
        const stale: BankSyncRun = await fixture.runs.begin(connection.id, 'daily');
        fixture.runs.rows = fixture.runs.rows.map((row) =>
            row.id === stale.id ? { ...row, startedAt: new Date(Date.now() - 2 * 3_600_000) } : row
        );
        for (let index = 0; index < 33; index += 1) {
            const run: BankSyncRun = await fixture.runs.begin(connection.id, 'daily');
            await fixture.runs.conclude(run.id, 'succeeded', { accounts: 0, fetched: 0, inserted: 0, updated: 0, duplicates: 0 }, null);
        }

        await fixture.syncApplication.handle(payloadOf(fixture, 0, 'manual'));

        expect(fixture.ingestion.batches).toHaveLength(0);
        expect(fixture.runs.rows).toHaveLength(30);
        expect(fixture.runs.rows.some((row) => row.id === stale.id)).toBe(false);
        expect(fixture.metricEntries).toContainEqual(['vera_bank_sync_total', { trigger: 'manual', result: 'succeeded' }]);
        expect(fixture.metricEntries.some((entry) => (entry as unknown[])[0] === 'vera_bank_sync_duration_seconds')).toBe(true);
        expect(fixture.metricEntries.some((entry) => (entry as unknown[])[0] === 'vera_bank_transactions_fetched_total')).toBe(true);
    });

    it('compra pendente que some depois de 7 dias e volta efetivada no fechamento da fatura é importada', async () => {
        const fixture: SyncFixture = buildSyncFixture();
        const itemId: string = crypto.randomUUID();
        const connection = fixture.seedConnection({ externalItemId: itemId });
        const cardAccount = {
            id: 'card-1',
            type: 'CREDIT',
            subtype: 'CREDIT_CARD',
            name: 'Cartão',
            marketingName: null,
            number: '4321',
            currencyCode: 'BRL'
        };
        const tx = (id: string, date: string, status: string): MalvoTransaction => ({
            ...pending(id),
            accountId: 'card-1',
            date,
            amount: 173.9,
            status
        });
        const runDay = async (day: string, rows: MalvoTransaction[]): Promise<void> => {
            fixture.today.value = day;
            fixture.mockDriver.registerItem({
                id: itemId,
                clientUserId: connection.id,
                status: 'UPDATED',
                executionStatus: 'SUCCESS',
                customAccounts: [cardAccount],
                customTransactions: { 'card-1': rows }
            });
            await fixture.syncApplication.handle({ connectionId: connection.id, companyId: COMPANY_ID, trigger: 'daily' });
        };

        for (let day = '2026-10-15'; day <= '2026-10-21'; day = addDays(day, 1)) {
            await runDay(day, [tx('drogaria', '2026-10-14', 'PENDING')]);
        }
        for (let day = '2026-10-22'; day <= '2026-11-08'; day = addDays(day, 1)) {
            await runDay(day, []);
        }
        expect(fixture.ingestion.items()).toHaveLength(0);
        expect(fixture.links.rows[0]?.syncedThrough?.toISOString().slice(0, 10)).toBe('2026-11-08');

        await runDay('2026-11-09', [tx('drogaria', '2026-10-14', 'POSTED')]);

        expect(fixture.ingestion.items().map((item) => item.externalId)).toContain('malvo:drogaria');
        expect(fixture.links.rows[0]?.syncedThrough?.toISOString().slice(0, 10)).toBe('2026-11-09');
    });

    it('conexão feita no meio do ciclo importa a compra do começo dele quando a fatura fecha', async () => {
        const fixture: SyncFixture = buildSyncFixture();
        const itemId: string = crypto.randomUUID();
        const connection = fixture.seedConnection({ externalItemId: itemId });
        const cardAccount = {
            id: 'card-1',
            type: 'CREDIT',
            subtype: 'CREDIT_CARD',
            name: 'Cartão',
            marketingName: null,
            number: '4321',
            currencyCode: 'BRL'
        };
        const runDay = async (day: string, rows: MalvoTransaction[]): Promise<void> => {
            fixture.today.value = day;
            fixture.mockDriver.registerItem({
                id: itemId,
                clientUserId: connection.id,
                status: 'UPDATED',
                executionStatus: 'SUCCESS',
                customAccounts: [cardAccount],
                customTransactions: { 'card-1': rows }
            });
            await fixture.syncApplication.handle({ connectionId: connection.id, companyId: COMPANY_ID, trigger: 'daily' });
        };

        for (let day = '2026-10-25'; day <= '2026-11-08'; day = addDays(day, 1)) {
            await runDay(day, []);
        }
        await runDay('2026-11-09', [{ ...pending('comeco-ciclo'), accountId: 'card-1', date: '2026-10-10', status: 'POSTED' }]);

        expect(fixture.ingestion.items().map((item) => item.externalId)).toEqual(['malvo:comeco-ciclo']);
    });

    it.each(['OUTDATED', 'LOGIN_ERROR', 'WAITING_USER_INPUT', 'WAITING_USER_ACTION', 'ERROR'])(
        'item em %s por 15 dias importa o que vier sem avançar a data de corte e recupera ao voltar para UPDATED',
        async (degradedStatus: string) => {
            const fixture: SyncFixture = buildSyncFixture();
            const itemId: string = crypto.randomUUID();
            const connection = fixture.seedConnection({ externalItemId: itemId });
            const cardAccount = {
                id: 'card-1',
                type: 'CREDIT',
                subtype: 'CREDIT_CARD',
                name: 'Cartão',
                marketingName: null,
                number: '4321',
                currencyCode: 'BRL'
            };
            const posted = (id: string, date: string): MalvoTransaction => ({
                ...pending(id),
                accountId: 'card-1',
                date,
                status: 'POSTED'
            });
            const syncDay = async (
                day: string,
                rows: MalvoTransaction[],
                status: string,
                executionStatus: string | null
            ): Promise<void> => {
                fixture.today.value = day;
                fixture.mockDriver.registerItem({
                    id: itemId,
                    clientUserId: connection.id,
                    status,
                    executionStatus,
                    customAccounts: [cardAccount],
                    customTransactions: { 'card-1': rows }
                });
                await fixture.syncApplication.handle({ connectionId: connection.id, companyId: COMPANY_ID, trigger: 'daily' });
            };

            await syncDay('2026-10-01', [posted('antes', '2026-10-01')], 'UPDATED', 'SUCCESS');
            for (let dayOffset = 1; dayOffset <= 15; dayOffset += 1) {
                await syncDay(
                    addDays('2026-10-01', dayOffset),
                    [posted('antes', '2026-10-01'), posted('parcial', '2026-10-02')],
                    degradedStatus,
                    'ERROR'
                );
            }
            expect(fixture.ingestion.items().map((item) => item.externalId)).toContain('malvo:parcial');
            expect(fixture.links.rows[0]?.syncedThrough?.toISOString().slice(0, 10)).toBe('2026-10-01');

            await syncDay(
                '2026-10-17',
                [posted('antes', '2026-10-01'), posted('durante', '2026-10-03'), posted('recente', '2026-10-15')],
                'UPDATED',
                'SUCCESS'
            );

            expect(fixture.ingestion.items().map((item) => item.externalId)).toContain('malvo:durante');
            expect(fixture.links.rows[0]?.syncedThrough?.toISOString().slice(0, 10)).toBe('2026-10-17');
        }
    );

    it('primeira importação com PARTIAL_SUCCESS sem lançamentos não avança a data de corte e completa no dia seguinte', async () => {
        const fixture: SyncFixture = buildSyncFixture({}, { MALVO_INITIAL_HISTORY_DAYS: 200 });
        const itemId: string = crypto.randomUUID();
        const connection = fixture.seedConnection({ externalItemId: itemId });
        const cardAccount = {
            id: 'card-1',
            type: 'CREDIT',
            subtype: 'CREDIT_CARD',
            name: 'Cartão',
            marketingName: null,
            number: '4321',
            currencyCode: 'BRL'
        };
        const posted = (id: string, date: string): MalvoTransaction => ({
            ...pending(id),
            accountId: 'card-1',
            date,
            status: 'POSTED'
        });

        fixture.today.value = '2026-10-10';
        fixture.mockDriver.registerItem({
            id: itemId,
            clientUserId: connection.id,
            status: 'UPDATED',
            executionStatus: 'PARTIAL_SUCCESS',
            customAccounts: [cardAccount],
            customTransactions: { 'card-1': [] }
        });
        await fixture.syncApplication.handle({ connectionId: connection.id, companyId: COMPANY_ID, trigger: 'initial' });
        expect(fixture.links.rows[0]?.syncedThrough).toBeNull();

        fixture.mockDriver.registerItem({
            id: itemId,
            clientUserId: connection.id,
            status: 'UPDATED',
            executionStatus: null,
            customAccounts: [cardAccount],
            customTransactions: { 'card-1': [] }
        });
        await fixture.syncApplication.handle({ connectionId: connection.id, companyId: COMPANY_ID, trigger: 'daily' });
        expect(fixture.links.rows[0]?.syncedThrough).toBeNull();

        fixture.today.value = '2026-10-11';
        fixture.mockDriver.registerItem({
            id: itemId,
            clientUserId: connection.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS',
            customAccounts: [cardAccount],
            customTransactions: { 'card-1': [posted('historico', '2026-05-01'), posted('recente', '2026-10-09')] }
        });
        await fixture.syncApplication.handle({ connectionId: connection.id, companyId: COMPANY_ID, trigger: 'daily' });

        expect(fixture.ingestion.items().map((item) => item.externalId)).toEqual(['malvo:historico', 'malvo:recente']);
        expect(fixture.links.rows[0]?.syncedThrough?.toISOString().slice(0, 10)).toBe('2026-10-11');
    });

    it.each([
        ['503 em contas', 'listAccounts' as const, new MalvoUnavailableError('server_error', 503, null), 'provider_unavailable'],
        ['404 em contas', 'listAccounts' as const, new MalvoNotFoundError(), 'unexpected'],
        ['429 em lançamentos', 'listTransactions' as const, new MalvoUnavailableError('rate_limited', 429, 30), 'rate_limited']
    ])(
        'grava o estado do Item antes de propagar erro que não seja de autenticação (%s)',
        async (_label, failingCall, error, expectedCode) => {
            const fixture: SyncFixture = seeded();
            const connection = connectionOf(fixture);
            vi.spyOn(fixture.client, 'getItem').mockResolvedValue({
                id: ITEM_NUBANK,
                clientUserId: connection.id,
                status: 'LOGIN_ERROR',
                executionStatus: 'LOGIN_ERROR',
                connectorName: 'Nubank',
                institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
                lastUpdatedAt: new Date(),
                consentExpiresAt: null
            });
            vi.spyOn(fixture.client, failingCall).mockRejectedValueOnce(error);

            const directive = await fixture.syncApplication.handle(payloadOf(fixture));

            expect(directive.failure).toBe(error);
            expect(connectionOf(fixture)).toMatchObject({
                status: 'needs_attention',
                statusReason: 'login_error',
                providerStatus: 'LOGIN_ERROR'
            });
            expect(runsOf(fixture)[0]).toMatchObject({ status: 'failed', failureCode: expectedCode });
        }
    );

    it('importação antiga que termina depois de uma renovação não sobrescreve awaiting_authorization nem lastSuccessAt', async () => {
        const fixture: SyncFixture = buildSyncFixture();
        const conn = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: 612,
            status: 'needs_attention',
            statusReason: 'login_error'
        });
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: conn.id,
            status: 'OUTDATED',
            executionStatus: 'SUCCESS',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS',
            reauthorizeUrl: 'https://bank.example/reauth'
        });
        const originalGetItem = fixture.client.getItem.bind(fixture.client);
        let duringGetItemError: unknown = null;
        vi.spyOn(fixture.client, 'getItem').mockImplementationOnce(async (session: MalvoSession, itemId: string) => {
            const item = await originalGetItem(session, itemId);
            duringGetItemError = await fixture.connectionsApplication.reauthorize(conn.id).catch((caught: unknown) => caught);
            return item;
        });
        const originalListAccounts = fixture.client.listAccounts.bind(fixture.client);
        vi.spyOn(fixture.client, 'listAccounts').mockImplementationOnce(async (session: MalvoSession, itemId: string) => {
            const accounts = await originalListAccounts(session, itemId);
            await fixture.connectionsApplication.reauthorize(conn.id);
            return accounts;
        });

        await fixture.syncApplication.handle({ connectionId: conn.id, companyId: COMPANY_ID, trigger: 'manual' });

        expect(duringGetItemError).toMatchObject({ code: 'connections.creation_in_progress', status: 409 });
        expect(connectionOf(fixture)).toMatchObject({
            status: 'awaiting_authorization',
            statusReason: null,
            lastSuccessAt: null
        });
    });

    it.each([
        ['active', null],
        ['needs_attention', 'outdated'],
        ['needs_attention', 'login_error']
    ] as const)(
        'importação iniciada em %s/%s que lê UPDATED grava o estado antes de coletar e não sobrescreve item/error no meio',
        async (initialStatus, initialReason) => {
            const fixture: SyncFixture = buildSyncFixture({
                config: { MALVO_DRIVER: 'live', MALVO_WEBHOOK_SECRET: WEBHOOK_SENTINEL }
            });
            const conn = fixture.seedConnection({
                externalItemId: ITEM_NUBANK,
                connectorId: 612,
                status: initialStatus,
                statusReason: initialReason
            });
            fixture.mockDriver.registerItem({
                id: ITEM_NUBANK,
                clientUserId: conn.id,
                status: 'UPDATED',
                executionStatus: 'SUCCESS'
            });
            const originalListAccounts = fixture.client.listAccounts.bind(fixture.client);
            vi.spyOn(fixture.client, 'listAccounts').mockImplementationOnce(async (session: MalvoSession, itemId: string) => {
                const accounts = await originalListAccounts(session, itemId);
                fixture.mockDriver.registerItem({
                    id: ITEM_NUBANK,
                    clientUserId: conn.id,
                    status: 'LOGIN_ERROR',
                    executionStatus: 'LOGIN_ERROR'
                });
                await fixture.webhookApplication.process({ event: 'item/error', eventId: `evt-mid-${conn.id}`, itemId });
                return accounts;
            });

            await fixture.syncApplication.handle({ connectionId: conn.id, companyId: COMPANY_ID, trigger: 'webhook' });

            expect(connectionOf(fixture)).toMatchObject({
                status: 'needs_attention',
                statusReason: 'login_error',
                providerStatus: 'LOGIN_ERROR'
            });
        }
    );

    it('quando a trava da conexão está ocupada, a importação cede pela fila em 10s com failure null sem registrar execução falha', async () => {
        const fixture: SyncFixture = seeded();
        const conn = connectionOf(fixture);
        const getItemSpy = vi.spyOn(fixture.client, 'getItem');
        await fixture.lockRedis.acquireLock(`bank-auth:connection:${conn.id}`, 60_000, 'outro-worker');

        const busyDirective = await fixture.syncApplication.handle(payloadOf(fixture));

        expect(busyDirective).toEqual({ retryAfterSeconds: 10, failure: null });
        expect(runsOf(fixture)).toHaveLength(0);
        expect(getItemSpy).not.toHaveBeenCalled();

        await fixture.lockRedis.releaseLock(`bank-auth:connection:${conn.id}`, 'outro-worker');
        const readyDirective = await fixture.syncApplication.handle(payloadOf(fixture));

        expect(readyDirective).toEqual({ retryAfterSeconds: null, failure: null });
        expect(runsOf(fixture)).toHaveLength(1);
        expect(runsOf(fixture)[0]?.status).toBe('succeeded');
    });

    it.each(['disconnected', 'revoked'] as const)(
        'se a conexão muda durante getItem (%s) e applyItemIfStatusMatches devolve nulo, interrompe sem coletar nem tentar de novo',
        async (mutation) => {
            const fixture: SyncFixture = seeded();
            const conn = connectionOf(fixture);
            const originalGetItem = fixture.client.getItem.bind(fixture.client);
            const listAccountsSpy = vi.spyOn(fixture.client, 'listAccounts');
            const listTransactionsSpy = vi.spyOn(fixture.client, 'listTransactions');
            vi.spyOn(fixture.client, 'getItem').mockImplementationOnce(async (session: MalvoSession, itemId: string) => {
                const item = await originalGetItem(session, itemId);
                if (mutation === 'disconnected') {
                    await fixture.connectionsApplication.disconnect(conn.id, false);
                }
                if (mutation === 'revoked') {
                    fixture.connections.setStatus(conn.id, 'revoked', 'item_not_found');
                }
                return item;
            });

            const directive = await fixture.syncApplication.handle(payloadOf(fixture));

            expect(directive).toEqual({ retryAfterSeconds: null, failure: null });
            expect(listAccountsSpy).not.toHaveBeenCalled();
            expect(listTransactionsSpy).not.toHaveBeenCalled();
            expect(runsOf(fixture)[0]).toMatchObject({ status: 'failed', failureCode: 'interrupted' });
            expect(connectionOf(fixture)).toMatchObject({ lastSyncAt: null, lastSuccessAt: null });
        }
    );

    it('importação que termina depois de item/deleted não reativa conexão revogada nem grava lastSuccessAt, mas recupera needs_attention', async () => {
        const fixture: SyncFixture = buildSyncFixture({
            config: { MALVO_DRIVER: 'live', MALVO_WEBHOOK_SECRET: WEBHOOK_SENTINEL }
        });
        const active = fixture.seedConnection({ externalItemId: ITEM_NUBANK, connectorId: 612, status: 'active' });
        const recovering = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 201,
            status: 'needs_attention',
            statusReason: 'login_error'
        });
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: active.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });
        fixture.mockDriver.registerItem({
            id: ITEM_ITAU,
            clientUserId: recovering.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });

        const originalListAccounts = fixture.client.listAccounts.bind(fixture.client);
        vi.spyOn(fixture.client, 'listAccounts').mockImplementationOnce(async (session: MalvoSession, itemId: string) => {
            const accounts = await originalListAccounts(session, itemId);
            await fixture.mockDriver.deleteItem(session, itemId);
            await fixture.webhookApplication.process({ event: 'item/deleted', eventId: 'evt-del-mid-sync', itemId });
            return accounts;
        });

        await fixture.syncApplication.handle({ connectionId: active.id, companyId: COMPANY_ID, trigger: 'daily' });
        await fixture.syncApplication.handle({ connectionId: recovering.id, companyId: COMPANY_ID, trigger: 'daily' });

        expect(fixture.connections.rows.find((row) => row.id === active.id)).toMatchObject({
            status: 'revoked',
            statusReason: 'item_not_found',
            lastSyncAt: null,
            lastSuccessAt: null
        });
        expect(fixture.connections.rows.find((row) => row.id === recovering.id)).toMatchObject({
            status: 'active',
            statusReason: null,
            lastSuccessAt: expect.any(Date)
        });
    });

    it('preserva o erro 429 com Retry-After quando listAccounts falha depois de gravar o estado do Item', async () => {
        const fixture: SyncFixture = seeded();
        const limited: MalvoUnavailableError = new MalvoUnavailableError('rate_limited', 429, 45);
        vi.spyOn(fixture.client, 'listAccounts').mockRejectedValueOnce(limited);
        const applyItem = vi.spyOn(fixture.connectionDomain, 'applyItemIfStatusMatches');

        const directive = await fixture.syncApplication.handle(payloadOf(fixture));

        expect(directive).toEqual({ retryAfterSeconds: 45, failure: limited });
        expect(applyItem).toHaveBeenCalledTimes(1);
        expect(runsOf(fixture)[0]).toMatchObject({ status: 'failed', failureCode: 'rate_limited' });
    });

    it('chama applyItemIfStatusMatches uma única vez na inspeção inicial e interrompe antes de coletar quando ela falha', async () => {
        const fixture: SyncFixture = seeded();
        const saveError: Error = new Error('db_down');
        const applyItem = vi.spyOn(fixture.connectionDomain, 'applyItemIfStatusMatches').mockRejectedValue(saveError);
        const listAccounts = vi.spyOn(fixture.client, 'listAccounts');

        const directive = await fixture.syncApplication.handle(payloadOf(fixture));

        expect(applyItem).toHaveBeenCalledTimes(1);
        expect(listAccounts).not.toHaveBeenCalled();
        expect(directive).toEqual({ retryAfterSeconds: null, failure: saveError });
        expect(runsOf(fixture)[0]).toMatchObject({ status: 'failed', failureCode: 'unexpected' });

        const changed: SyncFixture = buildSyncFixture();
        const conn = changed.seedConnection({ externalItemId: ITEM_NUBANK, status: 'needs_attention', statusReason: 'outdated' });
        changed.mockDriver.registerItem({ id: ITEM_NUBANK, clientUserId: conn.id, status: 'UPDATED', executionStatus: 'SUCCESS' });
        const originalList = changed.client.listAccounts.bind(changed.client);
        vi.spyOn(changed.client, 'listAccounts').mockImplementationOnce((session: MalvoSession, itemId: string) => {
            changed.connections.setStatus(conn.id, 'revoked', 'item_not_found');
            return originalList(session, itemId);
        });

        await changed.syncApplication.handle({ connectionId: conn.id, companyId: COMPANY_ID, trigger: 'manual' });

        expect(connectionOf(changed)).toMatchObject({ status: 'revoked', statusReason: 'item_not_found' });
    });

    it('preserva a maior espera acumulada quando uma conta posterior falha com 429 fatal, sem afetar recusa de autenticação', async () => {
        const rateFixture: SyncFixture = seeded();
        let rateCall: number = 0;
        vi.spyOn(rateFixture.client, 'listTransactions').mockImplementation(() => {
            rateCall += 1;
            if (rateCall === 1) {
                return Promise.reject(new MalvoUnavailableError('server_error', 503, 120));
            }
            return Promise.reject(new MalvoUnavailableError('rate_limited', 429, 10));
        });

        const rateDirective = await rateFixture.syncApplication.handle(payloadOf(rateFixture));

        expect(rateDirective.retryAfterSeconds).toBe(120);
        expect(rateDirective.failure).toBeInstanceOf(MalvoUnavailableError);
        expect(rateDirective.failure).toMatchObject({ reason: 'rate_limited', httpStatus: 429, retryAfterSeconds: 120 });
        expect(runsOf(rateFixture)[0]).toMatchObject({ status: 'failed', failureCode: 'rate_limited' });

        const authFixture: SyncFixture = seeded();
        let authCall: number = 0;
        vi.spyOn(authFixture.client, 'listTransactions').mockImplementation(() => {
            authCall += 1;
            if (authCall === 1) {
                return Promise.reject(new MalvoUnavailableError('server_error', 503, 120));
            }
            return Promise.reject(new MalvoAuthRejectedError());
        });

        const authDirective = await authFixture.syncApplication.handle(payloadOf(authFixture));

        expect(authDirective.retryAfterSeconds).toBeNull();
        expect(authDirective.failure).toBeInstanceOf(MalvoAuthRejectedError);
        expect(runsOf(authFixture)[0]).toMatchObject({ status: 'failed', failureCode: 'provider_auth_failed' });
    });

    it('preserva a falha e o Retry-After das contas quando todas falham sem regravar o estado do Item no fim', async () => {
        const allFailed: SyncFixture = seeded();
        const error503: MalvoUnavailableError = new MalvoUnavailableError('server_error', 503, 45);
        const applyItem = vi.spyOn(allFailed.connectionDomain, 'applyItemIfStatusMatches');
        vi.spyOn(allFailed.client, 'listTransactions').mockRejectedValue(error503);

        const allFailedDirective = await allFailed.syncApplication.handle(payloadOf(allFailed));

        expect(allFailedDirective).toEqual({ retryAfterSeconds: 45, failure: error503 });
        expect(applyItem).toHaveBeenCalledTimes(1);
        expect(runsOf(allFailed)[0]).toMatchObject({ status: 'failed', failureCode: 'account_failed' });
    });
});
