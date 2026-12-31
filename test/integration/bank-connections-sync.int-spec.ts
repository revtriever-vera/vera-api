import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../src/core/context/app-context.port';
import { LogService } from '../../src/core/observability/log.service';
import { LegacyPluggyItemHandler } from '../../src/modules/bank-connections/access/queue/legacy-pluggy-item.handler';
import { ConnectionSyncApplication, SyncDirective } from '../../src/modules/bank-connections/application/connection-sync.application';
import { SyncFanoutApplication } from '../../src/modules/bank-connections/application/sync-fanout.application';
import { ITEM_IN_PROGRESS_RETRY_SECONDS } from '../../src/modules/bank-connections/domain/bank-connections.types';
import { MockItemRegistration, MockMalvoClientDriver } from '../../src/modules/bank-connections/drivers/mock-malvo-client.driver';
import { MalvoAuthRejectedError, MalvoItemInProgressError } from '../../src/modules/bank-connections/ports/malvo-client.errors';
import { MalvoClientPort, MalvoItem, MalvoTransaction } from '../../src/modules/bank-connections/ports/malvo-client.port';
import { MalvoAuthenticatorService } from '../../src/modules/bank-connections/services/malvo-authenticator.service';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { SpendingDataset, SpendingDatasetService } from '../../src/modules/transactions/services/spending-dataset.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { MESSAGE_TYPES } from '../../src/shared/constants/queues.constants';
import { DateUtil } from '../../src/shared/utils/date.util';
import { Account, AllocationHarness } from './support/allocation-harness';
import { CapturingPublisher, PublishedMessage } from './support/queue';

const CONNECTIONS: string = '/spending/connections';
const SYNC_TYPE: string = MESSAGE_TYPES.bankConnectionsSyncRequested;
const LOGO_PATH: RegExp = /^\/spending\/institution-logos\/[\w-]+\.[0-9a-f]{64}$/;

interface ConnectionBody {
    readonly id: string;
    readonly status: string;
    readonly statusReason: string | null;
    readonly institutionLogoUrl: string | null;
    readonly syncing: boolean;
    readonly lastSyncAt: string | null;
    readonly lastSuccessAt: string | null;
    readonly accounts: { name: string; kind: string; numberLast4: string | null }[];
    readonly lastRun: { trigger: string; status: string; inserted: number; failureCode: string | null } | null;
}

interface OverviewBody {
    readonly connections: ConnectionBody[];
}

interface ProblemBody {
    readonly type: string;
}

interface SummaryBody {
    readonly month: string;
    readonly expensesMinor: number;
    readonly income: { minor: number };
    readonly categories: { systemKey: string | null; spentMinor: number }[];
}

interface TransactionRow {
    readonly externalId: string;
    readonly source: string;
    readonly amountMinor: string;
    readonly accountName: string;
    readonly accountProvider: string;
    readonly accountExternalId: string;
}

interface SyncPayload {
    readonly connectionId: string;
    readonly companyId: string;
    readonly trigger: string;
}

interface SeededConnection {
    readonly id: string;
    readonly externalItemId: string;
}

type MockPreset = 'nubank' | 'itau';

const PRESETS: Readonly<Record<MockPreset, Omit<MockItemRegistration, 'id' | 'clientUserId'>>> = {
    nubank: {
        connectorName: 'Nubank',
        institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
        status: 'UPDATED',
        executionStatus: 'SUCCESS',
        accountKeys: ['nubank-checking', 'nubank-card']
    },
    itau: {
        connectorName: 'Itaú',
        institutionLogoUrl: 'https://logos.example/connectors/itau.png',
        status: 'UPDATED',
        executionStatus: 'SUCCESS',
        accountKeys: ['itau-checking']
    }
};

describe('bank connections sync', () => {
    const publisher: CapturingPublisher = new CapturingPublisher();
    let harness: AllocationHarness;
    let sync: ConnectionSyncApplication;
    let fanout: SyncFanoutApplication;
    let legacyHandler: LegacyPluggyItemHandler;
    let client: MalvoClientPort;
    let mockDriver: MockMalvoClientDriver;
    let authenticator: MalvoAuthenticatorService;
    let dataset: SpendingDataset;

    beforeAll(async () => {
        harness = await AllocationHarness.start('bank_sync', publisher);
        sync = harness.app.get(ConnectionSyncApplication, { strict: false });
        fanout = harness.app.get(SyncFanoutApplication, { strict: false });
        legacyHandler = harness.app.get(LegacyPluggyItemHandler, { strict: false });
        client = harness.app.get(MalvoClientPort, { strict: false });
        mockDriver = harness.app.get(MockMalvoClientDriver, { strict: false });
        authenticator = harness.app.get(MalvoAuthenticatorService, { strict: false });
        dataset = new SpendingDatasetService().build(DateUtil.todayInBrazil());
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        await harness.stop();
    });

    async function seedMalvo(
        account: Account,
        preset: MockPreset,
        overrides: Partial<Omit<MockItemRegistration, 'id'>> = {}
    ): Promise<SeededConnection> {
        const id: string = crypto.randomUUID();
        const externalItemId: string = crypto.randomUUID();
        const base = PRESETS[preset];
        const connectorName: string = overrides.connectorName ?? base.connectorName ?? 'Banco';
        const logoUrl: string | null =
            overrides.institutionLogoUrl === undefined ? (base.institutionLogoUrl ?? null) : overrides.institutionLogoUrl;
        await harness.pg.query(
            `INSERT INTO "BankConnections" ("id", "companyId", "provider", "externalItemId", "connectorName", "institutionLogoUrl", "status", "providerStatus")
             VALUES ($1, $2, 'malvo', $3, $4, $5, 'active', 'UPDATED')`,
            [id, account.company.id, externalItemId, connectorName, logoUrl]
        );
        mockDriver.registerItem({
            ...base,
            ...overrides,
            id: externalItemId,
            clientUserId: overrides.clientUserId === undefined ? id : overrides.clientUserId
        });
        return { id, externalItemId };
    }

    async function runAsWorker<T>(work: () => Promise<T>): Promise<T> {
        return harness.app.get(AppContext).run({ requestId: 'worker', locale: 'pt-BR' }, work);
    }

    async function syncConnection(account: Account, connectionId: string, trigger: string = 'initial'): Promise<SyncDirective> {
        return runAsWorker(async () => sync.handle({ connectionId, companyId: account.company.id, trigger }));
    }

    function messagesOf(trigger: string, companyId: string): PublishedMessage[] {
        return publisher.published.filter((message) => {
            const payload: SyncPayload = message.payload as SyncPayload;
            return message.type === SYNC_TYPE && payload.trigger === trigger && payload.companyId === companyId;
        });
    }

    async function process(messages: readonly PublishedMessage[]): Promise<void> {
        for (const message of messages) {
            await runAsWorker(async () => sync.handle(message.payload));
        }
    }

    async function overview(account: Account): Promise<ConnectionBody[]> {
        return (await harness.call<OverviewBody>(account.token, 'GET', CONNECTIONS)).body.connections;
    }

    async function transactionRows(account: Account): Promise<TransactionRow[]> {
        const result = await harness.pg.query<TransactionRow>(
            `SELECT t."externalId", t."source", t."amountMinor", a."name" AS "accountName",
                    a."provider" AS "accountProvider", a."externalId" AS "accountExternalId"
               FROM "Transactions" t JOIN "FinancialAccounts" a ON a."id" = t."accountId"
              WHERE t."companyId" = $1 AND t."deletedAt" IS NULL`,
            [account.company.id]
        );
        return result.rows;
    }

    async function summary(account: Account): Promise<SummaryBody> {
        const response = await harness.call<SummaryBody>(account.token, 'GET', '/spending/summary');
        expect(response.status).toBe(200);
        return response.body;
    }

    async function loadDirectly(account: Account): Promise<void> {
        const accounts: FinancialAccountService = harness.app.get(FinancialAccountService, { strict: false });
        const ingestion: TransactionIngestionService = harness.app.get(TransactionIngestionService, { strict: false });
        for (const spec of dataset.accounts) {
            const created = await harness.inCompany(account.company.id, async () =>
                accounts.upsertProviderAccount({
                    provider: 'malvo',
                    externalId: `malvo:direct-${spec.key}`,
                    kind: spec.kind,
                    name: spec.name,
                    institutionName: spec.institutionName,
                    numberLast4: spec.numberLast4,
                    currency: spec.currency
                })
            );
            const items = dataset.transactions
                .filter((transaction) => transaction.accountKey === spec.key)
                .map((transaction) => ({
                    externalId: `malvo:direct-${transaction.key}`,
                    date: transaction.date,
                    amountMinor: transaction.amountMinor,
                    currency: 'BRL',
                    description: transaction.description,
                    counterpartyName: transaction.counterpartyName,
                    counterpartyDocument: transaction.counterpartyDocument,
                    providerCategoryId: transaction.providerCategoryId
                }));
            await harness.inCompany(account.company.id, async () =>
                ingestion.ingest({ accountId: created.id, source: 'bank_connection', importId: null, items })
            );
        }
    }

    it('sincroniza Malvo gravando provider=malvo, externalId=malvo:<id>, source=bank_connection e o conjunto canônico', async () => {
        const account: Account = await harness.signUp('canonico');
        const control: Account = await harness.signUp('controle');
        await loadDirectly(control);
        const nubank: SeededConnection = await seedMalvo(account, 'nubank');
        const itau: SeededConnection = await seedMalvo(account, 'itau');

        await syncConnection(account, nubank.id, 'initial');
        await syncConnection(account, itau.id, 'initial');

        const connections: ConnectionBody[] = await overview(account);
        expect(connections.map((connection) => connection.accounts.map((entry) => entry.name).sort())).toEqual([
            ['Nubank Cartão', 'Nubank Conta'],
            ['Itaú Conta Corrente']
        ]);
        expect(connections.map((connection) => connection.institutionLogoUrl)).toEqual([
            expect.stringMatching(LOGO_PATH),
            expect.stringMatching(LOGO_PATH)
        ]);
        expect(JSON.stringify(connections)).not.toContain('logos.example');
        expect(connections.every((connection) => connection.status === 'active' && !connection.syncing)).toBe(true);
        expect(connections.every((connection) => connection.lastRun?.status === 'succeeded')).toBe(true);
        expect(connections.every((connection) => connection.lastSuccessAt !== null)).toBe(true);
        const rows: TransactionRow[] = await transactionRows(account);
        expect(rows).toHaveLength(dataset.transactions.length);
        expect(rows.every((row) => row.source === 'bank_connection')).toBe(true);
        expect(rows.every((row) => row.externalId.startsWith('malvo:'))).toBe(true);
        expect(rows.every((row) => row.accountProvider === 'malvo' && row.accountExternalId.startsWith('malvo:'))).toBe(true);
        const netflix = rows.find((row) => row.externalId.endsWith(':nubank-card:netflix') && row.accountName === 'Nubank Cartão');
        expect(Number(netflix?.amountMinor)).toBe(-5590);
        const origins = await harness.pg.query<{ description: string; categorySource: string }>(
            `SELECT "description", "categorySource" FROM "Transactions" WHERE "companyId" = $1 AND "description" = 'SALARIO EMPRESA X'`,
            [account.company.id]
        );
        expect(origins.rows.length).toBeGreaterThan(0);
        expect(origins.rows.every((row) => row.categorySource === 'provider')).toBe(true);
        const strip = (_key: string, value: unknown): unknown => (_key === 'id' || _key === 'categoryId' ? undefined : value);
        expect(JSON.stringify(await summary(account), strip)).toBe(JSON.stringify(await summary(control), strip));
    });

    it('conta com mais de 500 transações importa todas as páginas sem duplicar', async () => {
        const account: Account = await harness.signUp('paginacao');
        const today: string = DateUtil.todayInBrazil();
        const total: number = 550;
        const accountId: string = `big-acc-${crypto.randomUUID()}`;
        const items: MalvoTransaction[] = Array.from({ length: total }, (_unused, index) => ({
            id: `tx-${String(index)}`,
            accountId,
            date: today,
            description: `COMPRA PAGINA ${String(index)}`,
            descriptionRaw: null,
            amount: -12.34,
            currencyCode: 'BRL',
            amountInAccountCurrency: null,
            status: 'POSTED',
            categoryId: null,
            paymentData: null,
            merchant: null,
            installmentNumber: null,
            installmentTotal: null
        }));
        const seeded: SeededConnection = await seedMalvo(account, 'itau', {
            connectorName: 'Banco Grande',
            customAccounts: [
                {
                    id: accountId,
                    type: 'BANK',
                    subtype: 'CHECKING_ACCOUNT',
                    name: 'Conta Movimento',
                    marketingName: null,
                    number: '8888',
                    currencyCode: 'BRL'
                }
            ],
            customTransactions: { [accountId]: items }
        });

        const directive: SyncDirective = await syncConnection(account, seeded.id, 'initial');

        expect(directive).toEqual({ retryAfterSeconds: null, failure: null });
        const stored: TransactionRow[] = await transactionRows(account);
        expect(stored).toHaveLength(total);
        expect(new Set(stored.map((row) => row.externalId)).size).toBe(total);
        expect((await overview(account))[0]?.lastRun).toMatchObject({ status: 'succeeded', inserted: total });
    });

    it('isolamento: clientUserId diferente ou ausente não importa nada, revoga a conexão e registra erro sem dado pessoal', async () => {
        const account: Account = await harness.signUp('owner-mismatch');
        const foreignOwner: string = crypto.randomUUID();
        const different: SeededConnection = await seedMalvo(account, 'nubank', { clientUserId: foreignOwner });
        const missing: SeededConnection = await seedMalvo(account, 'itau', { clientUserId: null });
        const errorLog = vi.spyOn(harness.app.get(LogService, { strict: false }), 'error');

        const first: SyncDirective = await syncConnection(account, different.id, 'daily');
        const second: SyncDirective = await syncConnection(account, missing.id, 'daily');

        expect(first).toEqual({ retryAfterSeconds: null, failure: null });
        expect(second).toEqual({ retryAfterSeconds: null, failure: null });
        expect(await transactionRows(account)).toHaveLength(0);
        const accountsCount = await harness.pg.query('SELECT 1 FROM "FinancialAccounts" WHERE "companyId" = $1', [account.company.id]);
        expect(accountsCount.rowCount).toBe(0);
        const listed: ConnectionBody[] = await overview(account);
        expect(listed.map((connection) => [connection.status, connection.statusReason, connection.lastSuccessAt])).toEqual([
            ['revoked', 'item_owner_mismatch', null],
            ['revoked', 'item_owner_mismatch', null]
        ]);
        const logged: string = JSON.stringify(errorLog.mock.calls);
        expect(logged).toContain('item_owner_mismatch');
        expect(logged).not.toContain(foreignOwner);
        expect(logged).not.toContain(different.externalItemId);
        expect(logged).not.toContain(missing.externalItemId);
        errorLog.mockRestore();
    });

    it('item em CREATING, UPDATING ou LOGIN_IN_PROGRESS não conclui e reagenda até ficar UPDATED', async () => {
        const account: Account = await harness.signUp('in-progress');
        const seeded: SeededConnection = await seedMalvo(account, 'itau', { status: 'CREATING', executionStatus: 'CREATED' });

        for (const pendingStatus of ['CREATING', 'UPDATING', 'LOGIN_IN_PROGRESS'] as const) {
            mockDriver.registerItem({
                ...PRESETS.itau,
                id: seeded.externalItemId,
                clientUserId: seeded.id,
                status: pendingStatus,
                executionStatus: 'CREATED'
            });

            const directive: SyncDirective = await syncConnection(account, seeded.id, 'initial');

            expect(directive.retryAfterSeconds).toBe(ITEM_IN_PROGRESS_RETRY_SECONDS);
            expect(directive.failure).toBeInstanceOf(MalvoItemInProgressError);
            expect(await transactionRows(account)).toHaveLength(0);
            expect((await overview(account))[0]).toMatchObject({
                status: 'active',
                lastSuccessAt: null,
                lastRun: { status: 'failed', failureCode: 'item_in_progress' }
            });
        }

        mockDriver.registerItem({ ...PRESETS.itau, id: seeded.externalItemId, clientUserId: seeded.id, status: 'UPDATED' });
        const finalDirective: SyncDirective = await syncConnection(account, seeded.id, 'initial');

        expect(finalDirective).toEqual({ retryAfterSeconds: null, failure: null });
        expect((await transactionRows(account)).length).toBeGreaterThan(0);
        expect((await overview(account))[0]?.lastRun?.status).toBe('succeeded');
    });

    it('falha de autenticação na Malvo é da instalação: não altera conexões nem lastSyncAt, registra erro e tenta de novo', async () => {
        const account: Account = await harness.signUp('auth-inst');
        const first: SeededConnection = await seedMalvo(account, 'nubank');
        await seedMalvo(account, 'itau');
        const beforeRows = await harness.pg.query(
            `SELECT "id", "status", "statusReason", "providerStatus", "connectorName", "lastSyncAt", "lastSuccessAt", "updatedAt"
               FROM "BankConnections" WHERE "companyId" = $1 ORDER BY "id"`,
            [account.company.id]
        );
        authenticator.invalidate();
        const errorLog = vi.spyOn(harness.app.get(LogService, { strict: false }), 'error');
        const authSpy = vi.spyOn(client, 'authenticate').mockRejectedValueOnce(new MalvoAuthRejectedError());

        const authDirective: SyncDirective = await syncConnection(account, first.id, 'daily');
        authSpy.mockRestore();

        authenticator.invalidate();
        const itemSpy = vi.spyOn(client, 'getItem').mockRejectedValueOnce(new MalvoAuthRejectedError());
        const itemDirective: SyncDirective = await syncConnection(account, first.id, 'daily');
        itemSpy.mockRestore();

        const afterAuthRows = await harness.pg.query(
            `SELECT "id", "status", "statusReason", "providerStatus", "connectorName", "lastSyncAt", "lastSuccessAt", "updatedAt"
               FROM "BankConnections" WHERE "companyId" = $1 ORDER BY "id"`,
            [account.company.id]
        );
        expect(authDirective.failure).toBeInstanceOf(MalvoAuthRejectedError);
        expect(itemDirective.failure).toBeInstanceOf(MalvoAuthRejectedError);
        expect(afterAuthRows.rows).toEqual(beforeRows.rows);

        authenticator.invalidate();
        const accountsSpy = vi.spyOn(client, 'listAccounts').mockRejectedValue(new MalvoAuthRejectedError());
        const accountsDirective: SyncDirective = await syncConnection(account, first.id, 'daily');
        accountsSpy.mockRestore();

        const afterAccountsRows = await harness.pg.query<{
            id: string;
            status: string;
            statusReason: string | null;
            lastSyncAt: Date | null;
            lastSuccessAt: Date | null;
        }>(
            `SELECT "id", "status", "statusReason", "lastSyncAt", "lastSuccessAt"
               FROM "BankConnections" WHERE "companyId" = $1 ORDER BY "id"`,
            [account.company.id]
        );
        expect(accountsDirective.failure).toBeInstanceOf(MalvoAuthRejectedError);
        expect(afterAccountsRows.rows.find((row) => row.id === first.id)).toEqual({
            id: first.id,
            status: 'active',
            statusReason: null,
            lastSyncAt: null,
            lastSuccessAt: null
        });
        expect((await overview(account))[0]?.lastRun).toMatchObject({ status: 'failed', failureCode: 'provider_auth_failed' });
        expect(JSON.stringify(errorLog.mock.calls)).toContain('provider_auth_failed');

        errorLog.mockRestore();
        mockDriver.registerItem({ ...PRESETS.nubank, id: first.externalItemId, clientUserId: first.id, status: 'UPDATED' });
        expect(await syncConnection(account, first.id, 'daily')).toEqual({ retryAfterSeconds: null, failure: null });
        expect((await overview(account))[0]?.lastRun?.status).toBe('succeeded');
    });

    it('conexão legada da Pluggy não sincroniza nem aparece na lista, suas transações ficam e fila legada termina limpa', async () => {
        const account: Account = await harness.signUp('legado-pluggy');
        const legacyConnectionId: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "BankConnections" ("id", "companyId", "provider", "externalItemId", "connectorName", "status")
             VALUES ($1, $2, 'pluggy', $3, 'Pluggy Antigo', 'active')`,
            [legacyConnectionId, account.company.id, crypto.randomUUID()]
        );
        const accounts: FinancialAccountService = harness.app.get(FinancialAccountService, { strict: false });
        const ingestion: TransactionIngestionService = harness.app.get(TransactionIngestionService, { strict: false });
        const legacyAccount = await harness.inCompany(account.company.id, async () =>
            accounts.upsertProviderAccount({
                provider: 'pluggy',
                externalId: `pluggy-legacy-${crypto.randomUUID()}`,
                kind: 'checking',
                name: 'Conta Legada',
                currency: 'BRL'
            })
        );
        const txDate: string = `${dataset.closedMonth}-15`;
        await harness.inCompany(account.company.id, async () =>
            ingestion.ingest({
                accountId: legacyAccount.id,
                source: 'pluggy',
                importId: null,
                items: [
                    {
                        externalId: `pluggy:legacy-${crypto.randomUUID()}`,
                        date: txDate,
                        amountMinor: -4200,
                        currency: 'BRL',
                        description: 'HISTORICO PLUGGY'
                    }
                ]
            })
        );
        publisher.published.length = 0;

        expect(await overview(account)).toEqual([]);
        expect((await harness.call<ProblemBody>(account.token, 'POST', `${CONNECTIONS}/${legacyConnectionId}/sync`)).status).toBe(404);
        await runAsWorker(async () => fanout.handleTick());
        expect(messagesOf('daily', account.company.id)).toEqual([]);
        expect(await syncConnection(account, legacyConnectionId, 'daily')).toEqual({ retryAfterSeconds: null, failure: null });

        await expect(
            runAsWorker(async () =>
                legacyHandler.handle({
                    type: MESSAGE_TYPES.bankConnectionsPluggyItemCreated,
                    requestId: 'legacy-req',
                    companyId: account.company.id,
                    occurredAt: new Date().toISOString(),
                    trace: {},
                    payload: { companyId: account.company.id, itemId: crypto.randomUUID() }
                })
            )
        ).resolves.toBeUndefined();

        const listed = await harness.call<{ data: { description: string }[] }>(
            account.token,
            'GET',
            `/spending/transactions?month=${dataset.closedMonth}`
        );
        expect(listed.body.data.map((entry) => entry.description)).toEqual(['HISTORICO PLUGGY']);
    });

    it('tick diário deduplica jobId neutro, espaça execuções e isola companies', async () => {
        const first: Account = await harness.signUp('tick-a');
        const second: Account = await harness.signUp('tick-b');
        const firstConn: SeededConnection = await seedMalvo(first, 'nubank');
        const secondConn: SeededConnection = await seedMalvo(second, 'itau');
        const errorLog = vi.spyOn(harness.app.get(LogService, { strict: false }), 'error');

        await runAsWorker(async () => sync.handle({ connectionId: firstConn.id, companyId: second.company.id, trigger: 'daily' }));
        expect(errorLog).toHaveBeenCalledWith(expect.objectContaining({ meta: expect.objectContaining({ reason: 'company_mismatch' }) }));
        expect(await transactionRows(first)).toHaveLength(0);
        errorLog.mockRestore();

        publisher.published.length = 0;
        await runAsWorker(async () => fanout.handleTick());
        const tickA: PublishedMessage[] = messagesOf('daily', first.company.id);
        const tickB: PublishedMessage[] = messagesOf('daily', second.company.id);
        await runAsWorker(async () => fanout.handleTick());
        const tickATwice: PublishedMessage[] = messagesOf('daily', first.company.id);

        expect(tickA).toHaveLength(1);
        expect(tickB).toHaveLength(1);
        expect(tickA[0]?.options?.jobId).toMatch(/^bank-sync-/);
        expect(tickATwice.map((message) => message.options?.jobId)).toEqual([tickA[0]?.options?.jobId, tickA[0]?.options?.jobId]);

        await process([...tickA, ...tickB]);
        const before: number = (await transactionRows(first)).length;
        expect((await transactionRows(first)).every((row) => row.accountName.startsWith('Nubank'))).toBe(true);
        expect((await transactionRows(second)).every((row) => row.accountName === 'Itaú Conta Corrente')).toBe(true);
        await syncConnection(first, firstConn.id, 'daily');
        expect(await transactionRows(first)).toHaveLength(before);
        expect((await overview(first))[0]?.lastRun).toMatchObject({ trigger: 'daily', inserted: 0 });
        expect((await overview(second))[0]?.id).toBe(secondConn.id);
    });

    it('sincronização manual responde 202, 409 em andamento, 429 no limite, 404 inexistente e 422 revogada', async () => {
        const account: Account = await harness.signUp('manual');
        const active: SeededConnection = await seedMalvo(account, 'nubank');
        const revoked: SeededConnection = await seedMalvo(account, 'itau');
        await syncConnection(account, active.id, 'initial');
        publisher.published.length = 0;
        const path: string = `${CONNECTIONS}/${active.id}/sync`;
        let release: () => void = () => undefined;
        const gate: Promise<void> = new Promise<void>((resolve) => {
            release = resolve;
        });
        const original = client.getItem.bind(client);
        const spy = vi.spyOn(client, 'getItem').mockImplementation(async (session, itemId): Promise<MalvoItem | null> => {
            if (itemId === active.externalItemId) {
                await gate;
            }
            return original(session, itemId);
        });

        const first = await harness.call<{ queued: boolean }>(account.token, 'POST', path);
        const running: Promise<void> = process(messagesOf('manual', account.company.id));
        await vi.waitFor(async () => {
            expect((await overview(account)).find((connection) => connection.id === active.id)?.syncing).toBe(true);
        });
        const conflict = await harness.call<ProblemBody>(account.token, 'POST', path);
        release();
        await running;
        spy.mockRestore();

        expect(first).toMatchObject({ status: 202, body: { queued: true } });
        expect(conflict).toMatchObject({ status: 409, body: { type: 'connections.sync_in_progress' } });
        expect((await harness.call<{ queued: number }>(account.token, 'POST', `${CONNECTIONS}/sync`)).body).toEqual({ queued: 2 });

        const missingSpy = vi.spyOn(client, 'getItem').mockResolvedValueOnce(null);
        await syncConnection(account, revoked.id, 'daily');
        missingSpy.mockRestore();
        expect(await harness.call<ProblemBody>(account.token, 'POST', `${CONNECTIONS}/${revoked.id}/sync`)).toMatchObject({
            status: 422,
            body: { type: 'connections.item_not_found' }
        });
        expect(await harness.call<ProblemBody>(account.token, 'POST', `${CONNECTIONS}/${crypto.randomUUID()}/sync`)).toMatchObject({
            status: 404,
            body: { type: 'connections.connection_not_found' }
        });

        const rateAccount: Account = await harness.signUp('limite');
        const rateConn: SeededConnection = await seedMalvo(rateAccount, 'nubank');
        const statuses: number[] = [];
        for (let attempt = 0; attempt < 4; attempt += 1) {
            statuses.push((await harness.call(rateAccount.token, 'POST', `${CONNECTIONS}/${rateConn.id}/sync`)).status);
        }
        expect(statuses).toEqual([202, 202, 202, 429]);
    });
});
