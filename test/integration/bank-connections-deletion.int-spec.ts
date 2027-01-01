import { Queue } from 'bullmq';
import { Kysely, PostgresDialect } from 'kysely';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { down, up } from '../../migrations/20261231110000_create-bank-pending-item-deletions';
import { AppContext } from '../../src/core/context/app-context.port';
import { DatabaseClient } from '../../src/core/database/database.client';
import { LogService } from '../../src/core/observability/log.service';
import { RedisConnection } from '../../src/core/queue/redis.connection';
import { ConnectionsApplication } from '../../src/modules/bank-connections/application/connections.application';
import { MalvoWebhookApplication } from '../../src/modules/bank-connections/application/malvo-webhook.application';
import { SyncFanoutApplication } from '../../src/modules/bank-connections/application/sync-fanout.application';
import { bankConnectionsConfig } from '../../src/modules/bank-connections/config/bank-connections.config';
import { BankConnectionDomain } from '../../src/modules/bank-connections/domain/bank-connection.domain';
import {
    ACCOUNT_DELETION_ENQUEUE_DELAY_MS,
    AUTHORIZATION_CHECK_MINUTES
} from '../../src/modules/bank-connections/domain/bank-connections.types';
import { PendingItemDeletionDomain } from '../../src/modules/bank-connections/domain/pending-item-deletion.domain';
import { MalvoSession } from '../../src/modules/bank-connections/drivers/malvo-session';
import { MalvoUnavailableError } from '../../src/modules/bank-connections/ports/malvo-client.errors';
import { MalvoClientPort, MalvoConnector, MalvoItem } from '../../src/modules/bank-connections/ports/malvo-client.port';
import {
    authorizationCheckJobId,
    AuthorizationCheckPublisherService
} from '../../src/modules/bank-connections/services/authorization-check-publisher.service';
import { BankConnectionsAccountEraser } from '../../src/modules/bank-connections/services/bank-connections-account.eraser';
import { itemDeletionJobId } from '../../src/modules/bank-connections/services/malvo-item-deletion.service';
import { CompanyDomain } from '../../src/modules/identity/domain/company.domain';
import { AccountDataRegistry } from '../../src/modules/identity/services/account-data.registry';
import { AccountEmptinessService } from '../../src/modules/identity/services/account-emptiness.service';
import { PortfolioWatchAccountEraser } from '../../src/modules/portfolio-watch/services/portfolio-watch-account.eraser';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { bullPrefixFromEnvironment } from '../../src/shared/config/bull-prefix';
import { MESSAGE_TYPES, QUEUES } from '../../src/shared/constants/queues.constants';
import { Account, AllocationHarness } from './support/allocation-harness';
import { createIsolatedDatabase, IsolatedDatabase } from './support/isolated-database';
import { CapturingPublisher, PublishedMessage } from './support/queue';

const CONNECTIONS: string = '/spending/connections';
const VALID_CPF: string = '529.982.247-25';
const NUBANK_CONNECTOR: MalvoConnector = {
    id: 612,
    name: 'Nubank',
    institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
    country: 'BR',
    type: 'PERSONAL_BANK',
    credentialNames: ['cpf'],
    isSandbox: false,
    healthStatus: 'ONLINE'
};
const SAVED_ENV_KEYS: readonly string[] = [
    'MALVO_DRIVER',
    'MALVO_CLIENT_ID',
    'MALVO_CLIENT_SECRET',
    'MALVO_WEBHOOK_SECRET',
    'MALVO_WEBHOOK_BASE_URL'
];

function restoreEnv(snapshot: ReadonlyMap<string, string | undefined>): void {
    for (const [key, value] of snapshot.entries()) {
        if (value === undefined) {
            Reflect.deleteProperty(process.env, key);
            continue;
        }
        process.env[key] = value;
    }
}

function itemOf(
    id: string,
    clientUserId: string | null,
    status: string = 'UPDATED',
    executionStatus: string | null = 'SUCCESS'
): MalvoItem {
    return {
        id,
        clientUserId,
        status,
        executionStatus,
        connectorName: 'Nubank',
        institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
        lastUpdatedAt: new Date(),
        consentExpiresAt: new Date(Date.now() + 90 * 86_400_000)
    };
}

async function waitForPostgresLock(pg: Client, queryPattern: string): Promise<void> {
    await vi.waitFor(
        async () => {
            const waiting = await pg.query<{ total: number }>(
                `SELECT count(*)::int AS total
                   FROM pg_locks l
                   JOIN pg_stat_activity a ON a.pid = l.pid
                  WHERE a.datname = current_database()
                    AND NOT l.granted
                    AND a.pid <> pg_backend_pid()
                    AND a.query ILIKE $1`,
                [queryPattern]
            );
            expect(waiting.rows[0]?.total).toBeGreaterThan(0);
        },
        { timeout: 5000, interval: 20 }
    );
}

describe('bank connections item deletion (MALVO_DRIVER=live)', () => {
    const savedEnv: Map<string, string | undefined> = new Map<string, string | undefined>();
    const publisher: CapturingPublisher = new CapturingPublisher();
    let harness: AllocationHarness;
    let client: MalvoClientPort;
    let connectionsApp: ConnectionsApplication;
    let webhookApp: MalvoWebhookApplication;
    let fanoutApp: SyncFanoutApplication;
    let pendingDomain: PendingItemDeletionDomain;
    let logService: LogService;
    let redis: RedisConnection;
    let deleteSpy: MockInstance<MalvoClientPort['deleteItem']>;
    let failDeletes: MalvoUnavailableError | null = null;
    const liveItems: Map<string, MalvoItem> = new Map<string, MalvoItem>();
    const deletedItems: string[] = [];

    beforeAll(async () => {
        for (const key of SAVED_ENV_KEYS) {
            savedEnv.set(key, process.env[key]);
        }
        harness = await AllocationHarness.start('bank_deletion_live', publisher, [], {
            MALVO_DRIVER: 'live',
            MALVO_CLIENT_ID: '3f9a1b2c-4d5e-4f60-8a9b-c2e1d3f4a5b6',
            MALVO_CLIENT_SECRET: 'live-client-secret-placeholder',
            MALVO_WEBHOOK_SECRET: 'whsec_test_deletion_secret'
        });
        client = harness.app.get(MalvoClientPort, { strict: false });
        connectionsApp = harness.app.get(ConnectionsApplication, { strict: false });
        webhookApp = harness.app.get(MalvoWebhookApplication, { strict: false });
        fanoutApp = harness.app.get(SyncFanoutApplication, { strict: false });
        pendingDomain = harness.app.get(PendingItemDeletionDomain, { strict: false });
        logService = harness.app.get(LogService, { strict: false });
        redis = harness.app.get(RedisConnection, { strict: false });

        vi.spyOn(client, 'authenticate').mockResolvedValue(new MalvoSession('live-jwt'));
        vi.spyOn(client, 'listConnectors').mockResolvedValue([NUBANK_CONNECTOR]);
        vi.spyOn(client, 'getItem').mockImplementation((_session, itemId) => Promise.resolve(liveItems.get(itemId) ?? null));
        vi.spyOn(client, 'reauthorizeItem').mockImplementation((_session, itemId) => {
            const current: MalvoItem = liveItems.get(itemId) ?? itemOf(itemId, null, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING');
            const updated: MalvoItem = { ...current, status: 'LOGIN_IN_PROGRESS', executionStatus: 'USER_AUTHORIZATION_PENDING' };
            liveItems.set(itemId, updated);
            return Promise.resolve({ item: updated, authorizationUrl: 'https://bank.example/reauth' });
        });
        deleteSpy = vi.spyOn(client, 'deleteItem').mockImplementation((_session, itemId) => {
            if (failDeletes !== null) {
                return Promise.reject(failDeletes);
            }
            deletedItems.push(itemId);
            liveItems.delete(itemId);
            return Promise.resolve();
        });
    });

    beforeEach(async () => {
        publisher.published.length = 0;
        publisher.removed.length = 0;
        deleteSpy.mockClear();
        failDeletes = null;
        liveItems.clear();
        deletedItems.length = 0;
        await harness.pg.query('DELETE FROM "BankPendingItemDeletions"');
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        try {
            await harness.stop();
        } finally {
            restoreEnv(savedEnv);
        }
    });

    async function runAsWorker<T>(work: () => Promise<T>): Promise<T> {
        return harness.app.get(AppContext).run({ requestId: 'worker-deletion', locale: 'pt-BR' }, work);
    }

    async function seedConnection(
        companyId: string,
        externalItemId: string,
        overrides: {
            status?: string;
            authorizationRequestedAt?: Date | null;
            lastSuccessAt?: Date | null;
            connectorId?: number;
            deletedAt?: Date | null;
        } = {}
    ): Promise<string> {
        const id: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "BankConnections"
               ("id", "companyId", "provider", "externalItemId", "connectorId", "connectorName", "status", "providerStatus", "authorizationRequestedAt", "lastSuccessAt", "deletedAt")
             VALUES ($1, $2, 'malvo', $3, $4, 'Nubank', $5, 'UPDATED', $6, $7, $8)`,
            [
                id,
                companyId,
                externalItemId,
                overrides.connectorId ?? NUBANK_CONNECTOR.id,
                overrides.status ?? 'active',
                overrides.authorizationRequestedAt ?? new Date(),
                overrides.lastSuccessAt ?? null,
                overrides.deletedAt ?? null
            ]
        );
        return id;
    }

    it('desconectar confere clientUserId, exclui o Item, trata 404 como encerrado e nunca exclui dono diferente', async () => {
        const owner: Account = await harness.signUp('del-ok');
        const ownedItem: string = crypto.randomUUID();
        const goneItem: string = crypto.randomUUID();
        const foreignItem: string = crypto.randomUUID();
        const ownedId: string = await seedConnection(owner.company.id, ownedItem);
        const goneId: string = await seedConnection(owner.company.id, goneItem);
        const foreignId: string = await seedConnection(owner.company.id, foreignItem);
        liveItems.set(ownedItem, itemOf(ownedItem, ownedId));
        liveItems.set(foreignItem, itemOf(foreignItem, crypto.randomUUID()));

        expect((await harness.call(owner.token, 'DELETE', `${CONNECTIONS}/${ownedId}`)).status).toBe(204);
        expect((await harness.call(owner.token, 'DELETE', `${CONNECTIONS}/${goneId}`)).status).toBe(204);
        expect((await harness.call(owner.token, 'DELETE', `${CONNECTIONS}/${foreignId}`)).status).toBe(204);

        expect(deletedItems).toEqual([ownedItem]);
        expect(liveItems.has(ownedItem)).toBe(false);
        expect(liveItems.has(foreignItem)).toBe(true);
        const remaining = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
        expect(remaining.rows[0]?.total).toBe(0);
    });

    it('Malvo fora do ar na desconexão grava pendência, tenta com espera na fila, mantém após falha final e retoma depois', async () => {
        const owner: Account = await harness.signUp('del-outage');
        const itemId: string = crypto.randomUUID();
        const connId: string = await seedConnection(owner.company.id, itemId);
        liveItems.set(itemId, itemOf(itemId, connId));
        failDeletes = new MalvoUnavailableError('server_error', 503, null);

        expect((await harness.call(owner.token, 'DELETE', `${CONNECTIONS}/${connId}`)).status).toBe(204);

        const pendingRows = await harness.pg.query<{
            id: string;
            connectionId: string;
            externalItemId: string;
            reason: string;
            attempts: number;
            lastFailureReason: string | null;
        }>('SELECT "id", "connectionId", "externalItemId", "reason", "attempts", "lastFailureReason" FROM "BankPendingItemDeletions"');
        expect(pendingRows.rows).toHaveLength(1);
        const pending = pendingRows.rows[0]!;
        expect(pending).toMatchObject({
            connectionId: connId,
            externalItemId: itemId,
            reason: 'disconnected',
            attempts: 1,
            lastFailureReason: 'provider_unavailable'
        });
        const queued: PublishedMessage | undefined = publisher.published.find(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsItemDeletionRequested
        );
        expect(queued?.payload).toEqual({ pendingId: pending.id });
        expect(queued?.options).toMatchObject({
            delayMs: 60_000,
            attempts: 5,
            backoffDelayMs: 60_000,
            retryFailed: true,
            ephemeral: true
        });
        expect(JSON.stringify(queued)).not.toContain(itemId);

        failDeletes = new MalvoUnavailableError('rate_limited', 429, 30);
        const retryDirective = await runAsWorker(async () => connectionsApp.handlePendingDeletion(queued?.payload, false));
        expect(retryDirective.retryAfterSeconds).toBe(30);

        failDeletes = new MalvoUnavailableError('server_error', 503, null);
        const exhaustedDirective = await runAsWorker(async () => connectionsApp.handlePendingDeletion(queued?.payload, true));
        expect(exhaustedDirective.failure).toBeInstanceOf(MalvoUnavailableError);
        const afterExhaust = await harness.pg.query<{ attempts: number }>(
            'SELECT "attempts" FROM "BankPendingItemDeletions" WHERE "id" = $1',
            [pending.id]
        );
        expect(afterExhaust.rows[0]?.attempts).toBe(3);

        failDeletes = null;
        publisher.published.length = 0;
        await runAsWorker(async () => fanoutApp.handleTick());
        const resumed: PublishedMessage | undefined = publisher.published.find(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsItemDeletionRequested
        );
        expect(resumed?.payload).toEqual({ pendingId: pending.id });
        await runAsWorker(async () => connectionsApp.handlePendingDeletion(resumed?.payload, false));

        expect(liveItems.has(itemId)).toBe(false);
        expect(deletedItems).toEqual([itemId]);
        const left = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
        expect(left.rows[0]?.total).toBe(0);
    });

    it('excluir conta da Vera com a Malvo fora do ar preserva pendências (inclusive já desconectada) após cascade e retoma depois', async () => {
        const departing: Account = await harness.signUp('del-account-outage');
        const bystander: Account = await harness.signUp('del-account-stay');
        const activeItem: string = crypto.randomUUID();
        const failedDisconnectItem: string = crypto.randomUUID();
        const alreadySoftDeletedItem: string = crypto.randomUUID();
        const bystanderItem: string = crypto.randomUUID();

        const activeConn: string = await seedConnection(departing.company.id, activeItem);
        const failedConn: string = await seedConnection(departing.company.id, failedDisconnectItem);
        const softDeletedConn: string = await seedConnection(departing.company.id, alreadySoftDeletedItem, {
            status: 'disconnected',
            deletedAt: new Date()
        });
        const bystanderConn: string = await seedConnection(bystander.company.id, bystanderItem);

        liveItems.set(activeItem, itemOf(activeItem, activeConn));
        liveItems.set(failedDisconnectItem, itemOf(failedDisconnectItem, failedConn));
        liveItems.set(alreadySoftDeletedItem, itemOf(alreadySoftDeletedItem, softDeletedConn));
        liveItems.set(bystanderItem, itemOf(bystanderItem, bystanderConn));

        failDeletes = new MalvoUnavailableError('server_error', 503, null);
        expect((await harness.call(departing.token, 'DELETE', `${CONNECTIONS}/${failedConn}`)).status).toBe(204);
        deleteSpy.mockClear();
        publisher.published.length = 0;

        const accountDelete = await harness.call(departing.token, 'DELETE', '/account', { confirmEmail: departing.user.email });
        expect(accountDelete.status).toBe(204);
        expect(deleteSpy).not.toHaveBeenCalled();

        const queuedOnDelete: PublishedMessage[] = publisher.published.filter(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsItemDeletionRequested
        );
        expect(queuedOnDelete).toHaveLength(3);
        expect(queuedOnDelete.map((entry) => ({ delayMs: entry.options?.delayMs, ephemeral: entry.options?.ephemeral }))).toEqual([
            { delayMs: ACCOUNT_DELETION_ENQUEUE_DELAY_MS, ephemeral: true },
            { delayMs: ACCOUNT_DELETION_ENQUEUE_DELAY_MS, ephemeral: true },
            { delayMs: ACCOUNT_DELETION_ENQUEUE_DELAY_MS, ephemeral: true }
        ]);

        const companyLeft = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "Companies" WHERE "id" = $1', [
            departing.company.id
        ]);
        const connectionsLeft = await harness.pg.query<{ total: number }>(
            'SELECT count(*)::int AS total FROM "BankConnections" WHERE "companyId" = $1',
            [departing.company.id]
        );
        expect(companyLeft.rows[0]?.total).toBe(0);
        expect(connectionsLeft.rows[0]?.total).toBe(0);

        const survived = await harness.pg.query<{ id: string; connectionId: string; externalItemId: string; reason: string }>(
            'SELECT "id", "connectionId", "externalItemId", "reason" FROM "BankPendingItemDeletions" ORDER BY "createdAt" ASC'
        );
        expect(survived.rows).toHaveLength(3);
        expect(survived.rows.map((row) => row.externalItemId)).toEqual(
            expect.arrayContaining([activeItem, failedDisconnectItem, alreadySoftDeletedItem])
        );
        expect(survived.rows.every((row) => row.reason === 'account_deleted')).toBe(true);

        failDeletes = null;
        publisher.published.length = 0;
        await runAsWorker(async () => fanoutApp.handleTick());
        const deletionJobs: PublishedMessage[] = publisher.published.filter(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsItemDeletionRequested
        );
        expect(deletionJobs).toHaveLength(3);
        for (const job of deletionJobs) {
            await runAsWorker(async () => connectionsApp.handlePendingDeletion(job.payload, false));
        }

        expect(liveItems.has(activeItem)).toBe(false);
        expect(liveItems.has(failedDisconnectItem)).toBe(false);
        expect(liveItems.has(alreadySoftDeletedItem)).toBe(false);
        expect(liveItems.has(bystanderItem)).toBe(true);
        const afterResume = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
        expect(afterResume.rows[0]?.total).toBe(0);
    });

    it('vencimento exclui Item só sem histórico, preserva com histórico e não exclui quando renovação concorre', async () => {
        const owner: Account = await harness.signUp('del-expired');
        const overdueAt: Date = new Date(Date.now() - 61 * 60_000);
        const staleAt: Date = new Date(Date.now() - 25 * 60 * 60_000);

        const noHistoryItem: string = crypto.randomUUID();
        const withAccountItem: string = crypto.randomUUID();
        const withSuccessItem: string = crypto.randomUUID();
        const racingItem: string = crypto.randomUUID();

        const noHistoryId: string = await seedConnection(owner.company.id, noHistoryItem, {
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt,
            connectorId: 612
        });
        const withAccountId: string = await seedConnection(owner.company.id, withAccountItem, {
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt,
            connectorId: 201
        });
        const withSuccessId: string = await seedConnection(owner.company.id, withSuccessItem, {
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt,
            lastSuccessAt: new Date('2026-10-10T10:00:00.000Z'),
            connectorId: 202
        });
        const racingId: string = await seedConnection(owner.company.id, racingItem, {
            status: 'awaiting_authorization',
            authorizationRequestedAt: staleAt,
            connectorId: 203
        });

        const accounts: FinancialAccountService = harness.app.get(FinancialAccountService, { strict: false });
        const linked = await harness.inCompany(owner.company.id, async () =>
            accounts.upsertProviderAccount({
                provider: 'malvo',
                externalId: 'malvo:hist-acc',
                kind: 'checking',
                name: 'Conta',
                currency: 'BRL'
            })
        );
        await harness.pg.query(
            'INSERT INTO "BankConnectionAccounts" ("id","companyId","connectionId","accountId","externalAccountId") VALUES (gen_random_uuid(),$1,$2,$3,$4)',
            [owner.company.id, withAccountId, linked.id, 'hist-acc']
        );

        for (const [itemId, connId] of [
            [noHistoryItem, noHistoryId],
            [withAccountItem, withAccountId],
            [withSuccessItem, withSuccessId],
            [racingItem, racingId]
        ] as const) {
            liveItems.set(itemId, itemOf(itemId, connId, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING'));
        }

        expect((await harness.call(owner.token, 'POST', `${CONNECTIONS}/${noHistoryId}/check`)).status).toBe(200);
        expect((await harness.call(owner.token, 'POST', `${CONNECTIONS}/${withAccountId}/check`)).status).toBe(200);
        expect((await harness.call(owner.token, 'POST', `${CONNECTIONS}/${withSuccessId}/check`)).status).toBe(200);

        expect(liveItems.has(noHistoryItem)).toBe(false);
        expect(liveItems.has(withAccountItem)).toBe(true);
        expect(liveItems.has(withSuccessItem)).toBe(true);

        publisher.published.length = 0;
        await runAsWorker(async () => fanoutApp.handleTick());
        const finalCheckJob: PublishedMessage | undefined = publisher.published.find(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested
        );
        expect(finalCheckJob).toBeDefined();

        failDeletes = new MalvoUnavailableError('server_error', 503, null);
        publisher.published.length = 0;
        await runAsWorker(async () => connectionsApp.handleScheduledCheck(finalCheckJob?.payload, false));
        const raceJob: PublishedMessage | undefined = publisher.published.find(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsItemDeletionRequested
        );
        expect(raceJob).toBeDefined();
        failDeletes = null;

        expect((await harness.call(owner.token, 'POST', `${CONNECTIONS}/${racingId}/reauthorize`)).status).toBe(200);
        await runAsWorker(async () => connectionsApp.handlePendingDeletion(raceJob?.payload, false));

        expect(liveItems.has(racingItem)).toBe(true);
        const leftAfterRace = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
        expect(leftAfterRace.rows[0]?.total).toBe(0);

        const upgradeItem: string = crypto.randomUUID();
        const upgradeConn: string = crypto.randomUUID();
        const firstRec = await pendingDomain.record({
            connectionId: upgradeConn,
            externalItemId: upgradeItem,
            reason: 'expired',
            expectedAuthorizationRequestedAt: overdueAt
        });
        const upgraded = await pendingDomain.record({
            connectionId: upgradeConn,
            externalItemId: upgradeItem,
            reason: 'disconnected',
            expectedAuthorizationRequestedAt: null
        });
        const keptUnconditional = await pendingDomain.record({
            connectionId: upgradeConn,
            externalItemId: upgradeItem,
            reason: 'expired',
            expectedAuthorizationRequestedAt: staleAt
        });
        expect(upgraded.id).toBe(firstRec.id);
        expect(upgraded.reason).toBe('disconnected');
        expect(upgraded.expectedAuthorizationRequestedAt).toBeNull();
        expect(keptUnconditional.reason).toBe('disconnected');
        expect(keptUnconditional.expectedAuthorizationRequestedAt).toBeNull();
    });

    it('desconexão durante a criação com a Malvo fora grava pendência órfã que sobrevive à exclusão da conta e conclui na retomada', async () => {
        const owner: Account = await harness.signUp('del-mid-create');
        const createdItemId: string = crypto.randomUUID();
        const createSpy = vi.spyOn(client, 'createItem').mockImplementationOnce(async (_session, input) => {
            const item: MalvoItem = itemOf(createdItemId, input.clientUserId, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING');
            liveItems.set(createdItemId, item);
            failDeletes = new MalvoUnavailableError('server_error', 503, null);
            await harness.call(owner.token, 'DELETE', `${CONNECTIONS}/${input.clientUserId}`);
            return { item, authorizationUrl: 'https://bank.example/never' };
        });
        try {
            const response = await harness.call(owner.token, 'POST', CONNECTIONS, {
                connectorId: NUBANK_CONNECTOR.id,
                cpf: VALID_CPF
            });
            expect(response.status).toBe(404);
        } finally {
            createSpy.mockRestore();
        }

        expect((await harness.call(owner.token, 'DELETE', '/account', { confirmEmail: owner.user.email })).status).toBe(204);
        const pendingRows = await harness.pg.query<{ id: string; externalItemId: string; reason: string }>(
            'SELECT "id", "externalItemId", "reason" FROM "BankPendingItemDeletions"'
        );
        expect(pendingRows.rows).toEqual([{ id: expect.any(String), externalItemId: createdItemId, reason: 'orphan' }]);

        failDeletes = null;
        await runAsWorker(async () => connectionsApp.handlePendingDeletion({ pendingId: pendingRows.rows[0]?.id }, false));
        expect(liveItems.has(createdItemId)).toBe(false);
        const left = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
        expect(left.rows[0]?.total).toBe(0);
    });

    it('conta excluída durante a criação exclui ou grava pendência pela resposta e ignora aviso sem prova', async () => {
        const ownerUp: Account = await harness.signUp('del-acct-create-up');
        const itemUp: string = crypto.randomUUID();
        const createUpSpy = vi.spyOn(client, 'createItem').mockImplementationOnce(async (_session, input) => {
            const item: MalvoItem = itemOf(itemUp, input.clientUserId, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING');
            liveItems.set(itemUp, item);
            const removed = await harness.call(ownerUp.token, 'DELETE', '/account', { confirmEmail: ownerUp.user.email });
            expect(removed.status).toBe(204);
            return { item, authorizationUrl: 'https://bank.example/never-up' };
        });
        try {
            const response = await harness.call(ownerUp.token, 'POST', CONNECTIONS, {
                connectorId: NUBANK_CONNECTOR.id,
                cpf: VALID_CPF
            });
            expect(response.status).toBe(404);
        } finally {
            createUpSpy.mockRestore();
        }
        expect(liveItems.has(itemUp)).toBe(false);
        expect(deletedItems).toContain(itemUp);
        const pendingAfterUp = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
        expect(pendingAfterUp.rows[0]?.total).toBe(0);

        const ownerDown: Account = await harness.signUp('del-acct-create-down');
        const itemDown: string = crypto.randomUUID();
        const createDownSpy = vi.spyOn(client, 'createItem').mockImplementationOnce(async (_session, input) => {
            const item: MalvoItem = itemOf(itemDown, input.clientUserId, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING');
            liveItems.set(itemDown, item);
            failDeletes = new MalvoUnavailableError('server_error', 503, null);
            const removed = await harness.call(ownerDown.token, 'DELETE', '/account', { confirmEmail: ownerDown.user.email });
            expect(removed.status).toBe(204);
            return { item, authorizationUrl: 'https://bank.example/never-down' };
        });
        try {
            const response = await harness.call(ownerDown.token, 'POST', CONNECTIONS, {
                connectorId: NUBANK_CONNECTOR.id,
                cpf: VALID_CPF
            });
            expect(response.status).toBe(404);
        } finally {
            createDownSpy.mockRestore();
        }

        const companyLeft = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "Companies" WHERE "id" = $1', [
            ownerDown.company.id
        ]);
        expect(companyLeft.rows[0]?.total).toBe(0);
        const pendingAfterDown = await harness.pg.query<{ id: string; externalItemId: string; reason: string }>(
            'SELECT "id", "externalItemId", "reason" FROM "BankPendingItemDeletions"'
        );
        expect(pendingAfterDown.rows).toEqual([{ id: expect.any(String), externalItemId: itemDown, reason: 'orphan' }]);

        failDeletes = null;
        publisher.published.length = 0;
        await runAsWorker(async () => fanoutApp.handleTick());
        const resumedJob: PublishedMessage | undefined = publisher.published.find(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsItemDeletionRequested
        );
        expect(resumedJob?.payload).toEqual({ pendingId: pendingAfterDown.rows[0]?.id });
        await runAsWorker(async () => connectionsApp.handlePendingDeletion(resumedJob?.payload, false));
        expect(liveItems.has(itemDown)).toBe(false);
        expect(deletedItems).toContain(itemDown);
        const pendingCleared = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
        expect(pendingCleared.rows[0]?.total).toBe(0);

        const ownerWebhook: Account = await harness.signUp('del-acct-create-webhook');
        let lostConnId: string = '';
        const createTimeoutSpy = vi.spyOn(client, 'createItem').mockImplementationOnce((_session, input) => {
            lostConnId = input.clientUserId;
            return Promise.reject(new MalvoUnavailableError('timeout', null, null));
        });
        try {
            const response = await harness.call(ownerWebhook.token, 'POST', CONNECTIONS, {
                connectorId: NUBANK_CONNECTOR.id,
                cpf: VALID_CPF
            });
            expect(response.status).toBe(503);
        } finally {
            createTimeoutSpy.mockRestore();
        }

        expect((await harness.call(ownerWebhook.token, 'DELETE', '/account', { confirmEmail: ownerWebhook.user.email })).status).toBe(204);
        const connLeft = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankConnections" WHERE "id" = $1', [
            lostConnId
        ]);
        expect(connLeft.rows[0]?.total).toBe(0);

        const webhookItem: string = crypto.randomUUID();
        liveItems.set(webhookItem, itemOf(webhookItem, lostConnId, 'UPDATED', 'SUCCESS'));
        deleteSpy.mockClear();
        const infoLog = vi.spyOn(logService, 'info');
        try {
            const directive = await runAsWorker(async () =>
                webhookApp.process({ event: 'item/created', eventId: 'evt-deleted-account-no-proof', itemId: webhookItem })
            );
            expect(directive).toEqual({ retryAfterSeconds: null, failure: null });
            expect(deleteSpy).not.toHaveBeenCalled();
            expect(liveItems.has(webhookItem)).toBe(true);
            const pendingAfterWebhook = await harness.pg.query<{ total: number }>(
                'SELECT count(*)::int AS total FROM "BankPendingItemDeletions"'
            );
            expect(pendingAfterWebhook.rows[0]?.total).toBe(0);
            expect(infoLog).toHaveBeenCalledWith(
                expect.objectContaining({
                    message: 'malvo webhook event ignored',
                    identifier: 'bank-connections-webhook',
                    meta: { event: 'item/created', eventId: 'evt-deleted-account-no-proof', reason: 'connection_not_found' }
                })
            );
            expect(JSON.stringify(infoLog.mock.calls)).not.toContain(webhookItem);
        } finally {
            infoLog.mockRestore();
        }
    });

    it('retomada ordena por última tentativa com nunca tentadas primeiro e rotaciona falhas no Postgres', async () => {
        const oldestRecent = await pendingDomain.record({
            connectionId: crypto.randomUUID(),
            externalItemId: crypto.randomUUID(),
            reason: 'disconnected',
            expectedAuthorizationRequestedAt: null
        });
        const middleOlder = await pendingDomain.record({
            connectionId: crypto.randomUUID(),
            externalItemId: crypto.randomUUID(),
            reason: 'disconnected',
            expectedAuthorizationRequestedAt: null
        });
        const neverA = await pendingDomain.record({
            connectionId: crypto.randomUUID(),
            externalItemId: crypto.randomUUID(),
            reason: 'account_deleted',
            expectedAuthorizationRequestedAt: null
        });
        const neverB = await pendingDomain.record({
            connectionId: crypto.randomUUID(),
            externalItemId: crypto.randomUUID(),
            reason: 'orphan',
            expectedAuthorizationRequestedAt: null
        });

        await harness.pg.query('UPDATE "BankPendingItemDeletions" SET "createdAt" = $2 WHERE "id" = $1', [
            oldestRecent.id,
            new Date('2026-12-01T10:00:00.000Z')
        ]);
        await harness.pg.query('UPDATE "BankPendingItemDeletions" SET "createdAt" = $2 WHERE "id" = $1', [
            middleOlder.id,
            new Date('2026-12-02T10:00:00.000Z')
        ]);
        await harness.pg.query('UPDATE "BankPendingItemDeletions" SET "createdAt" = $2 WHERE "id" = $1', [
            neverA.id,
            new Date('2026-12-03T10:00:00.000Z')
        ]);
        await harness.pg.query('UPDATE "BankPendingItemDeletions" SET "createdAt" = $2 WHERE "id" = $1', [
            neverB.id,
            new Date('2026-12-04T10:00:00.000Z')
        ]);

        await pendingDomain.recordFailure(oldestRecent.id, 3, 'provider_unavailable', new Date('2026-12-03T10:00:00.000Z'));
        await pendingDomain.recordFailure(middleOlder.id, 1, 'provider_unavailable', new Date('2026-12-02T12:00:00.000Z'));

        const firstBatch = await pendingDomain.listForRetry(3);
        expect(firstBatch.map((row) => row.id)).toEqual([neverA.id, neverB.id, middleOlder.id]);

        const rotatedAt: Date = new Date('2026-12-05T10:00:00.000Z');
        await pendingDomain.recordFailure(neverA.id, 1, 'provider_unavailable', rotatedAt);
        await pendingDomain.recordFailure(neverB.id, 1, 'provider_unavailable', rotatedAt);

        const secondBatch = await pendingDomain.listForRetry(3);
        expect(secondBatch.map((row) => row.id)).toEqual([middleOlder.id, oldestRecent.id, neverA.id]);

        publisher.published.length = 0;
        await runAsWorker(async () => fanoutApp.handleTick());
        const resumedIds: string[] = publisher.published
            .filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsItemDeletionRequested)
            .map((entry) => (entry.payload as { pendingId: string }).pendingId);
        expect(resumedIds).toEqual([middleOlder.id, oldestRecent.id, neverA.id, neverB.id]);
    });

    it('trava ocupada na desconexão e na fila adia sem gastar tentativa, e desconectar durante a criação não deixa Item ativo', async () => {
        const owner: Account = await harness.signUp('del-lock-busy');
        const busyItem: string = crypto.randomUUID();
        const busyConn: string = await seedConnection(owner.company.id, busyItem);
        liveItems.set(busyItem, itemOf(busyItem, busyConn));
        const lockKey: string = `bank-auth:connection:${busyConn}`;
        expect(await redis.acquireLock(lockKey, 60_000, 'holder-test')).toBe(true);
        try {
            expect((await harness.call(owner.token, 'DELETE', `${CONNECTIONS}/${busyConn}`)).status).toBe(204);
            expect(deleteSpy).not.toHaveBeenCalled();
            expect(liveItems.has(busyItem)).toBe(true);
            const queued: PublishedMessage | undefined = publisher.published.find(
                (entry) => entry.type === MESSAGE_TYPES.bankConnectionsItemDeletionRequested
            );
            expect(queued?.options).toMatchObject({ delayMs: 10_000, retryFailed: true });

            const busyDirective = await runAsWorker(async () => connectionsApp.handlePendingDeletion(queued?.payload, true));
            expect(busyDirective).toEqual({ retryAfterSeconds: 10, failure: null });
            expect(deleteSpy).not.toHaveBeenCalled();
            const pendingRow = await harness.pg.query<{ attempts: number; lastAttemptAt: Date | null; lastFailureReason: string | null }>(
                'SELECT "attempts", "lastAttemptAt", "lastFailureReason" FROM "BankPendingItemDeletions" WHERE "connectionId" = $1',
                [busyConn]
            );
            expect(pendingRow.rows).toEqual([{ attempts: 0, lastAttemptAt: null, lastFailureReason: null }]);
        } finally {
            await redis.releaseLock(lockKey, 'holder-test');
        }

        const queuedJob: PublishedMessage | undefined = publisher.published.find(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsItemDeletionRequested
        );
        expect(await runAsWorker(async () => connectionsApp.handlePendingDeletion(queuedJob?.payload, false))).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
        expect(liveItems.has(busyItem)).toBe(false);
        expect(deletedItems).toContain(busyItem);

        const midCreateItem: string = crypto.randomUUID();
        const createSpy = vi.spyOn(client, 'createItem').mockImplementationOnce(async (_session, input) => {
            const item: MalvoItem = itemOf(midCreateItem, input.clientUserId, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING');
            liveItems.set(midCreateItem, item);
            expect((await harness.call(owner.token, 'DELETE', `${CONNECTIONS}/${input.clientUserId}`)).status).toBe(204);
            return { item, authorizationUrl: 'https://bank.example/never-live' };
        });
        try {
            const response = await harness.call(owner.token, 'POST', CONNECTIONS, {
                connectorId: NUBANK_CONNECTOR.id,
                cpf: VALID_CPF
            });
            expect(response.status).toBe(404);
        } finally {
            createSpy.mockRestore();
        }
        expect(liveItems.has(midCreateItem)).toBe(false);
        expect(deletedItems).toContain(midCreateItem);
        const left = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
        expect(left.rows[0]?.total).toBe(0);
    });

    it('criação concorrente com exclusão da conta sob FOR UPDATE não deixa Item ativo, e apagador que falha preserva bancos', async () => {
        const ownerRace: Account = await harness.signUp('del-race-for-update');
        const oldItem: string = crypto.randomUUID();
        const newItem: string = crypto.randomUUID();
        const oldConn: string = await seedConnection(ownerRace.company.id, oldItem, { connectorId: 613 });
        liveItems.set(oldItem, itemOf(oldItem, oldConn));

        let enteredCreate: () => void = () => undefined;
        const inCreate: Promise<void> = new Promise<void>((resolve) => {
            enteredCreate = resolve;
        });
        let releaseCreate: () => void = () => undefined;
        const createGate: Promise<void> = new Promise<void>((resolve) => {
            releaseCreate = resolve;
        });
        let newConnId: string = '';
        const createSpy = vi.spyOn(client, 'createItem').mockImplementationOnce(async (_session, input) => {
            newConnId = input.clientUserId;
            enteredCreate();
            await createGate;
            const created: MalvoItem = itemOf(newItem, input.clientUserId, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING');
            liveItems.set(newItem, created);
            return { item: created, authorizationUrl: 'https://bank.example/never-race' };
        });

        const connectionDomain: BankConnectionDomain = harness.app.get(BankConnectionDomain, { strict: false });
        const originalLock = connectionDomain.lockAllIncludingDeleted.bind(connectionDomain);
        const lockSpy = vi.spyOn(connectionDomain, 'lockAllIncludingDeleted').mockImplementationOnce(async () => {
            const lockedRows = await originalLock();
            releaseCreate();
            await waitForPostgresLock(harness.pg, '%update "BankConnections"%');
            return lockedRows;
        });

        try {
            const creating = harness.call(ownerRace.token, 'POST', CONNECTIONS, { connectorId: NUBANK_CONNECTOR.id, cpf: VALID_CPF });
            await inCreate;
            const deleting = harness.call(ownerRace.token, 'DELETE', '/account', { confirmEmail: ownerRace.user.email });
            const [createdRes, deletedRes] = await Promise.all([creating, deleting]);
            expect(deletedRes.status).toBe(204);
            expect(createdRes.status).toBe(404);
            expect(JSON.stringify(createdRes.body)).not.toContain('never-race');
        } finally {
            releaseCreate();
            createSpy.mockRestore();
            lockSpy.mockRestore();
        }

        expect(liveItems.has(newItem)).toBe(false);
        expect(deletedItems).toContain(newItem);
        const newConnLeft = await harness.pg.query<{ total: number }>(
            'SELECT count(*)::int AS total FROM "BankConnections" WHERE "id" = $1',
            [newConnId]
        );
        expect(newConnLeft.rows[0]?.total).toBe(0);

        const pendingOld = await harness.pg.query<{ id: string; externalItemId: string; reason: string }>(
            'SELECT "id", "externalItemId", "reason" FROM "BankPendingItemDeletions"'
        );
        expect(pendingOld.rows).toEqual([{ id: expect.any(String), externalItemId: oldItem, reason: 'account_deleted' }]);
        await runAsWorker(async () => connectionsApp.handlePendingDeletion({ pendingId: pendingOld.rows[0]?.id }, false));
        expect(liveItems.has(oldItem)).toBe(false);

        const ownerAbort: Account = await harness.signUp('del-abort-eraser');
        const abortItem: string = crypto.randomUUID();
        const abortConn: string = await seedConnection(ownerAbort.company.id, abortItem);
        const awaitingAt: Date = new Date();
        const awaitingConn: string = await seedConnection(ownerAbort.company.id, crypto.randomUUID(), {
            status: 'awaiting_authorization',
            authorizationRequestedAt: awaitingAt,
            connectorId: 201
        });
        await harness.pg.query('UPDATE "BankConnections" SET "externalItemId" = NULL WHERE "id" = $1', [awaitingConn]);
        liveItems.set(abortItem, itemOf(abortItem, abortConn));
        deleteSpy.mockClear();
        publisher.removed.length = 0;

        const registry: AccountDataRegistry = harness.app.get(AccountDataRegistry, { strict: false });
        const areas: string[] = registry.eraseAreas();
        expect(areas.indexOf('portfolio-watch')).toBeGreaterThan(areas.indexOf('bank_connections'));
        const bankEraser: BankConnectionsAccountEraser = harness.app.get(BankConnectionsAccountEraser, { strict: false });
        const bankEraseSpy = vi.spyOn(bankEraser, 'eraseAll');
        const portfolioWatchEraser: PortfolioWatchAccountEraser = harness.app.get(PortfolioWatchAccountEraser, { strict: false });
        const failingEraser = vi.spyOn(portfolioWatchEraser, 'eraseAll').mockRejectedValueOnce(new Error('area fora do ar'));
        try {
            const aborted = await harness.call(ownerAbort.token, 'DELETE', '/account', { confirmEmail: ownerAbort.user.email });
            expect(aborted.status).toBe(500);
        } finally {
            failingEraser.mockRestore();
            expect(bankEraseSpy).toHaveBeenCalledTimes(1);
            bankEraseSpy.mockRestore();
        }

        const keptConn = await harness.pg.query<{ status: string; deletedAt: Date | null }>(
            'SELECT "status", "deletedAt" FROM "BankConnections" WHERE "id" = $1',
            [abortConn]
        );
        const keptAwaiting = await harness.pg.query<{ status: string; deletedAt: Date | null }>(
            'SELECT "status", "deletedAt" FROM "BankConnections" WHERE "id" = $1',
            [awaitingConn]
        );
        expect(keptConn.rows[0]).toEqual({ status: 'active', deletedAt: null });
        expect(keptAwaiting.rows[0]).toEqual({ status: 'awaiting_authorization', deletedAt: null });
        expect(liveItems.has(abortItem)).toBe(true);
        expect(deleteSpy).not.toHaveBeenCalled();
        expect(publisher.removed).toHaveLength(0);
        const pendingAfterAbort = await harness.pg.query<{ total: number }>(
            'SELECT count(*)::int AS total FROM "BankPendingItemDeletions"'
        );
        expect(pendingAfterAbort.rows[0]?.total).toBe(0);
    });

    it('falha ao gravar pendência desfaz vencimento, descarte condicional preserva promoção e eraseIfEmpty não chama Malvo', async () => {
        const ownerExp: Account = await harness.signUp('del-tx-expire');
        const expItem: string = crypto.randomUUID();
        const overdueAt: Date = new Date(Date.now() - 61 * 60_000);
        const expConn: string = await seedConnection(ownerExp.company.id, expItem, {
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt
        });
        liveItems.set(expItem, itemOf(expItem, expConn, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING'));

        const payload = {
            connectionId: expConn,
            companyId: ownerExp.company.id,
            authorizationRequestedAt: overdueAt.toISOString(),
            stepMinutes: 60,
            final: true
        };
        const recordFailSpy = vi.spyOn(pendingDomain, 'record').mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));
        try {
            await expect(runAsWorker(async () => connectionsApp.handleScheduledCheck(payload, false))).rejects.toThrow(
                'Connection terminated unexpectedly'
            );
        } finally {
            recordFailSpy.mockRestore();
        }

        const rolledBack = await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [expConn]);
        expect(rolledBack.rows[0]?.status).toBe('awaiting_authorization');
        expect(liveItems.has(expItem)).toBe(true);

        await runAsWorker(async () => connectionsApp.handleScheduledCheck(payload, false));
        const expiredAfterRetry = await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [
            expConn
        ]);
        expect(expiredAfterRetry.rows[0]?.status).toBe('expired');
        expect(liveItems.has(expItem)).toBe(false);

        const promoConn: string = crypto.randomUUID();
        const promoItem: string = crypto.randomUUID();
        const v1: Date = new Date('2026-12-31T08:00:00.000Z');
        const promoRow = await pendingDomain.record({
            connectionId: promoConn,
            externalItemId: promoItem,
            reason: 'expired',
            expectedAuthorizationRequestedAt: v1
        });
        await harness.pg.query('BEGIN');
        try {
            await harness.pg.query(
                `UPDATE "BankPendingItemDeletions" SET "reason" = 'disconnected', "expectedAuthorizationRequestedAt" = NULL WHERE "id" = $1`,
                [promoRow.id]
            );
            const discardPromise = pendingDomain.resolveIfExpiredVersion(promoRow.id, v1);
            await waitForPostgresLock(harness.pg, '%delete from "BankPendingItemDeletions"%');
            await harness.pg.query('COMMIT');
            await discardPromise;
        } catch (error: unknown) {
            await harness.pg.query('ROLLBACK');
            throw error;
        }
        const promotedLeft = await harness.pg.query<{ reason: string; expectedAuthorizationRequestedAt: Date | null }>(
            'SELECT "reason", "expectedAuthorizationRequestedAt" FROM "BankPendingItemDeletions" WHERE "id" = $1',
            [promoRow.id]
        );
        expect(promotedLeft.rows).toEqual([{ reason: 'disconnected', expectedAuthorizationRequestedAt: null }]);
        await harness.pg.query('DELETE FROM "BankPendingItemDeletions"');

        const ownerEmpty: Account = await harness.signUp('del-empty-tx');
        const softItem: string = crypto.randomUUID();
        const softConn: string = await seedConnection(ownerEmpty.company.id, softItem, {
            status: 'disconnected',
            deletedAt: new Date()
        });
        liveItems.set(softItem, itemOf(softItem, softConn));
        deleteSpy.mockClear();

        const database: DatabaseClient = harness.app.get(DatabaseClient, { strict: false });
        const emptiness: AccountEmptinessService = harness.app.get(AccountEmptinessService, { strict: false });
        const erasedEmpty: boolean = await runAsWorker(async () =>
            database.withTransaction(async () => emptiness.eraseIfEmpty(ownerEmpty.company.id))
        );
        expect(erasedEmpty).toBe(true);
        expect(deleteSpy).not.toHaveBeenCalled();
        const emptyPending = await harness.pg.query<{ externalItemId: string; reason: string }>(
            'SELECT "externalItemId", "reason" FROM "BankPendingItemDeletions"'
        );
        expect(emptyPending.rows).toEqual([{ externalItemId: softItem, reason: 'account_deleted' }]);
    });
});

describe('bank pending item deletions real queue (ephemeral resumption)', () => {
    const savedEnv: Map<string, string | undefined> = new Map<string, string | undefined>();
    let realHarness: AllocationHarness;
    let realDbUrl: string;
    let client: MalvoClientPort;
    let fanoutApp: SyncFanoutApplication;
    let webhookApp: MalvoWebhookApplication;
    let pendingDomain: PendingItemDeletionDomain;
    let connectionDomain: BankConnectionDomain;
    let companyDomain: CompanyDomain;
    let checkPublisher: AuthorizationCheckPublisherService;
    let queue: Queue;
    let availabilityConfig: { MALVO_DRIVER: string; MALVO_ENABLED: boolean };
    const liveItems: Map<string, MalvoItem> = new Map<string, MalvoItem>();
    let failDeletes: MalvoUnavailableError | null = null;

    beforeAll(async () => {
        for (const key of SAVED_ENV_KEYS) {
            savedEnv.set(key, process.env[key]);
        }
        realHarness = await AllocationHarness.start('bank_deletion_real_queue', undefined, [], {
            MALVO_DRIVER: 'live',
            MALVO_CLIENT_ID: '3f9a1b2c-4d5e-4f60-8a9b-c2e1d3f4a5b6',
            MALVO_CLIENT_SECRET: 'live-client-secret-placeholder',
            MALVO_WEBHOOK_SECRET: 'whsec_test_real_queue_secret'
        });
        realDbUrl = process.env['DATABASE_URL'] ?? '';
        client = realHarness.app.get(MalvoClientPort, { strict: false });
        fanoutApp = realHarness.app.get(SyncFanoutApplication, { strict: false });
        webhookApp = realHarness.app.get(MalvoWebhookApplication, { strict: false });
        pendingDomain = realHarness.app.get(PendingItemDeletionDomain, { strict: false });
        connectionDomain = realHarness.app.get(BankConnectionDomain, { strict: false });
        companyDomain = realHarness.app.get(CompanyDomain, { strict: false });
        checkPublisher = realHarness.app.get(AuthorizationCheckPublisherService, { strict: false });
        availabilityConfig = realHarness.app.get<{ MALVO_DRIVER: string; MALVO_ENABLED: boolean }>(bankConnectionsConfig.KEY, {
            strict: false
        });
        queue = new Queue(QUEUES.bankConnections, {
            connection: realHarness.app.get(RedisConnection, { strict: false }).connection,
            prefix: bullPrefixFromEnvironment()
        });
        vi.spyOn(client, 'authenticate').mockResolvedValue(new MalvoSession('live-jwt'));
        vi.spyOn(client, 'listConnectors').mockResolvedValue([NUBANK_CONNECTOR]);
        vi.spyOn(client, 'getItem').mockImplementation((_session, itemId) => Promise.resolve(liveItems.get(itemId) ?? null));
        vi.spyOn(client, 'deleteItem').mockImplementation((_session, itemId) => {
            if (failDeletes !== null) {
                return Promise.reject(failDeletes);
            }
            liveItems.delete(itemId);
            return Promise.resolve();
        });
    });

    beforeEach(async () => {
        liveItems.clear();
        failDeletes = null;
        availabilityConfig.MALVO_DRIVER = 'live';
        availabilityConfig.MALVO_ENABLED = true;
        await realHarness.pg.query('DELETE FROM "BankPendingItemDeletions"');
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        await queue.close();
        try {
            await realHarness.stop();
        } finally {
            restoreEnv(savedEnv);
        }
    });

    async function runAsWorker<T>(work: () => Promise<T>): Promise<T> {
        return realHarness.app.get(AppContext).run({ requestId: 'worker-real-queue', locale: 'pt-BR' }, work);
    }

    async function seedReal(
        companyId: string,
        itemId: string | null,
        status: string = 'active',
        at: Date = new Date(),
        connectorId: number = 612
    ): Promise<string> {
        const id: string = crypto.randomUUID();
        await realHarness.pg.query(
            `INSERT INTO "BankConnections"
               ("id", "companyId", "provider", "externalItemId", "connectorId", "connectorName", "status", "providerStatus", "authorizationRequestedAt")
             VALUES ($1, $2, 'malvo', $3, $4, 'Nubank', $5, 'UPDATED', $6)`,
            [id, companyId, itemId, connectorId, status, at]
        );
        return id;
    }

    it('retomada diária reenvia pendência que concluiu em modo off ou foi promovida durante descarte', async () => {
        const ownerOff: Account = await realHarness.signUp('rq-off');
        const offItem: string = crypto.randomUUID();
        const offConn: string = await seedReal(ownerOff.company.id, offItem);
        liveItems.set(offItem, itemOf(offItem, offConn));
        failDeletes = new MalvoUnavailableError('rate_limited', 429, 1);
        expect((await realHarness.call(ownerOff.token, 'DELETE', `${CONNECTIONS}/${offConn}`)).status).toBe(204);

        const offPendingRows = await realHarness.pg.query<{ id: string }>('SELECT "id" FROM "BankPendingItemDeletions"');
        const offPendingId: string = offPendingRows.rows[0]!.id;
        availabilityConfig.MALVO_DRIVER = 'off';
        availabilityConfig.MALVO_ENABLED = false;

        await vi.waitFor(
            async () => {
                expect(await queue.getJobState(itemDeletionJobId(offPendingId))).toBe('unknown');
            },
            { timeout: 10_000, interval: 100 }
        );
        expect(liveItems.has(offItem)).toBe(true);

        failDeletes = null;
        availabilityConfig.MALVO_DRIVER = 'live';
        availabilityConfig.MALVO_ENABLED = true;
        await runAsWorker(async () => fanoutApp.handleTick());
        await vi.waitFor(
            async () => {
                expect(liveItems.has(offItem)).toBe(false);
                const left = await realHarness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
                expect(left.rows[0]?.total).toBe(0);
            },
            { timeout: 10_000, interval: 100 }
        );

        const ownerPromo: Account = await realHarness.signUp('rq-promo');
        const promoItem: string = crypto.randomUUID();
        const v1: Date = new Date(Date.now() - 62 * 60_000);
        const promoConn: string = await seedReal(ownerPromo.company.id, promoItem, 'awaiting_authorization', new Date());
        liveItems.set(promoItem, itemOf(promoItem, promoConn));
        const staleRow = await pendingDomain.record({
            connectionId: promoConn,
            externalItemId: promoItem,
            reason: 'expired',
            expectedAuthorizationRequestedAt: v1
        });
        const originalFind = connectionDomain.findIncludingDeletedAcrossTenants.bind(connectionDomain);
        const findSpy = vi.spyOn(connectionDomain, 'findIncludingDeletedAcrossTenants').mockImplementationOnce(async (id) => {
            const found = await originalFind(id);
            expect((await realHarness.call(ownerPromo.token, 'DELETE', `${CONNECTIONS}/${promoConn}`)).status).toBe(204);
            return found;
        });
        try {
            await runAsWorker(async () => fanoutApp.handleTick());
            await vi.waitFor(
                async () => {
                    expect(await queue.getJobState(itemDeletionJobId(staleRow.id))).toBe('unknown');
                },
                { timeout: 10_000, interval: 100 }
            );
        } finally {
            findSpy.mockRestore();
        }
        const promotedRows = await realHarness.pg.query<{ reason: string }>(
            'SELECT "reason" FROM "BankPendingItemDeletions" WHERE "id" = $1',
            [staleRow.id]
        );
        expect(promotedRows.rows).toEqual([{ reason: 'disconnected' }]);

        await runAsWorker(async () => fanoutApp.handleTick());
        await vi.waitFor(
            async () => {
                expect(liveItems.has(promoItem)).toBe(false);
                const left = await realHarness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
                expect(left.rows[0]?.total).toBe(0);
            },
            { timeout: 10_000, interval: 100 }
        );
    });

    it('falha após a captura desfaz pendências, não publica trabalho e preserva verificações agendadas na fila real', async () => {
        const owner: Account = await realHarness.signUp('rq-rollback-capture');
        const activeItem: string = crypto.randomUUID();
        const activeConn: string = await seedReal(owner.company.id, activeItem);
        const checkAt: Date = new Date();
        const awaitingConn: string = await seedReal(owner.company.id, null, 'awaiting_authorization', checkAt, 201);
        liveItems.set(activeItem, itemOf(activeItem, activeConn));

        await realHarness.inCompany(owner.company.id, async () => checkPublisher.schedule(awaitingConn, owner.company.id, checkAt));
        const checkIds: string[] = AUTHORIZATION_CHECK_MINUTES.map((step: number) => authorizationCheckJobId(awaitingConn, checkAt, step));
        for (const checkId of checkIds) {
            expect(await queue.getJobState(checkId)).toBe('delayed');
        }

        const eraseSpy = vi.spyOn(companyDomain, 'eraseCompany').mockRejectedValueOnce(new Error('falha depois da captura'));
        try {
            const failed = await realHarness.call(owner.token, 'DELETE', '/account', { confirmEmail: owner.user.email });
            expect(failed.status).toBe(500);
        } finally {
            eraseSpy.mockRestore();
        }

        const pendingAfterFail = await realHarness.pg.query<{ total: number }>(
            'SELECT count(*)::int AS total FROM "BankPendingItemDeletions"'
        );
        expect(pendingAfterFail.rows[0]?.total).toBe(0);
        const activeRow = await realHarness.pg.query<{ status: string; deletedAt: Date | null }>(
            'SELECT "status", "deletedAt" FROM "BankConnections" WHERE "id" = $1',
            [activeConn]
        );
        expect(activeRow.rows[0]).toEqual({ status: 'active', deletedAt: null });
        expect(liveItems.has(activeItem)).toBe(true);
        const deletionJobs = (await queue.getJobs(['delayed', 'waiting', 'active'])).filter(
            (job) => job.name === MESSAGE_TYPES.bankConnectionsItemDeletionRequested
        );
        expect(deletionJobs).toHaveLength(0);
        for (const checkId of checkIds) {
            expect(await queue.getJobState(checkId)).toBe('delayed');
        }

        expect((await realHarness.call(owner.token, 'DELETE', '/account', { confirmEmail: owner.user.email })).status).toBe(204);
        await vi.waitFor(
            async () => {
                expect(liveItems.has(activeItem)).toBe(false);
                const left = await realHarness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
                expect(left.rows[0]?.total).toBe(0);
                for (const checkId of checkIds) {
                    expect(await queue.getJobState(checkId)).toBe('unknown');
                }
            },
            { timeout: 10_000, interval: 100 }
        );
    });

    it('bloqueio da company impede vazamento em criação concorrente, evita impasse com coleta e aviso trata conexão apagada', async () => {
        const ownerGap: Account = await realHarness.signUp('rq-company-gap');
        const gapItem: string = crypto.randomUUID();
        const createGapSpy = vi.spyOn(client, 'createItem').mockImplementationOnce((_session, input) => {
            const created: MalvoItem = itemOf(gapItem, input.clientUserId, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING');
            liveItems.set(gapItem, created);
            return Promise.resolve({ item: created, authorizationUrl: 'https://bank.example/gap' });
        });
        await realHarness.pg.query('BEGIN');
        let gapDeleting: Promise<{ status: number; body: unknown }> | null = null;
        let gapCreating: Promise<{ status: number; body: unknown }> | null = null;
        try {
            await realHarness.pg.query('SELECT 1 FROM "Companies" WHERE "id" = $1 FOR KEY SHARE', [ownerGap.company.id]);
            gapDeleting = realHarness.call(ownerGap.token, 'DELETE', '/account', { confirmEmail: ownerGap.user.email });
            await waitForPostgresLock(realHarness.pg, '%from "Companies"%');
            gapCreating = realHarness.call(ownerGap.token, 'POST', CONNECTIONS, { connectorId: 612, cpf: VALID_CPF });
            let creatingFinished: boolean = false;
            void gapCreating.finally(() => {
                creatingFinished = true;
            });
            await vi.waitFor(
                async () => {
                    if (creatingFinished) {
                        return;
                    }
                    const waiting = await realHarness.pg.query<{ total: number }>(
                        `SELECT count(*)::int AS total
                           FROM pg_locks l
                           JOIN pg_stat_activity a ON a.pid = l.pid
                          WHERE a.datname = current_database()
                            AND NOT l.granted
                            AND a.pid <> pg_backend_pid()
                            AND a.query ILIKE '%insert into "BankConnections"%'`
                    );
                    expect(waiting.rows[0]?.total).toBeGreaterThan(0);
                },
                { timeout: 5000, interval: 20 }
            );
            await realHarness.pg.query('COMMIT');
        } catch (error: unknown) {
            await realHarness.pg.query('ROLLBACK');
            throw error;
        } finally {
            createGapSpy.mockRestore();
        }
        const [gapDeleted] = await Promise.all([gapDeleting, gapCreating]);
        expect(gapDeleted.status).toBe(204);
        await vi.waitFor(
            async () => {
                expect(liveItems.has(gapItem)).toBe(false);
                const left = await realHarness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
                expect(left.rows[0]?.total).toBe(0);
            },
            { timeout: 10_000, interval: 100 }
        );

        const ownerSync: Account = await realHarness.signUp('rq-no-deadlock');
        const syncItem: string = crypto.randomUUID();
        const syncConn: string = await seedReal(ownerSync.company.id, syncItem);
        liveItems.set(syncItem, itemOf(syncItem, syncConn));
        const syncPg: Client = new Client({ connectionString: realDbUrl });
        await syncPg.connect();
        const originalLock = connectionDomain.lockAllIncludingDeleted.bind(connectionDomain);
        let insertDone: Promise<unknown> = Promise.resolve(null);
        const syncLockSpy = vi.spyOn(connectionDomain, 'lockAllIncludingDeleted').mockImplementationOnce(async () => {
            const locked = await originalLock();
            insertDone = syncPg
                .query(
                    `INSERT INTO "BankSyncRuns" ("id", "companyId", "connectionId", "trigger", "status")
                     VALUES ($1, $2, $3, 'manual', 'running')`,
                    [crypto.randomUUID(), ownerSync.company.id, syncConn]
                )
                .then(() => null)
                .catch((error: unknown) => error);
            await waitForPostgresLock(realHarness.pg, '%insert into "BankSyncRuns"%');
            return locked;
        });
        try {
            const syncDeleted = await realHarness.call(ownerSync.token, 'DELETE', '/account', { confirmEmail: ownerSync.user.email });
            const insertError: unknown = await insertDone;
            expect(syncDeleted.status).toBe(204);
            expect(insertError).toMatchObject({ code: '23503' });
        } finally {
            syncLockSpy.mockRestore();
            await syncPg.end();
        }
        await vi.waitFor(
            async () => {
                expect(liveItems.has(syncItem)).toBe(false);
                const left = await realHarness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
                expect(left.rows[0]?.total).toBe(0);
            },
            { timeout: 10_000, interval: 100 }
        );

        const ownerHook: Account = await realHarness.signUp('rq-webhook-cascade');
        const hookConn: string = await seedReal(ownerHook.company.id, null, 'awaiting_authorization', new Date());
        const hookItem: string = crypto.randomUUID();
        liveItems.set(hookItem, itemOf(hookItem, hookConn, 'UPDATED', 'SUCCESS'));
        let enteredAdopt: () => void = () => undefined;
        const atAdopt: Promise<void> = new Promise<void>((resolve) => {
            enteredAdopt = resolve;
        });
        let releaseAdopt: () => void = () => undefined;
        const adoptGate: Promise<void> = new Promise<void>((resolve) => {
            releaseAdopt = resolve;
        });
        const originalAdopt = connectionDomain.adoptItemIfAwaiting.bind(connectionDomain);
        const adoptSpy = vi.spyOn(connectionDomain, 'adoptItemIfAwaiting').mockImplementationOnce(async (id, item, current) => {
            enteredAdopt();
            await adoptGate;
            return originalAdopt(id, item, current);
        });
        const hookLockSpy = vi.spyOn(connectionDomain, 'lockAllIncludingDeleted').mockImplementationOnce(async () => {
            const locked = await originalLock();
            releaseAdopt();
            await waitForPostgresLock(realHarness.pg, '%update "BankConnections"%');
            return locked;
        });
        try {
            const hookPromise = runAsWorker(async () =>
                webhookApp.process({ event: 'item/updated', eventId: 'evt-adopt-cascade', itemId: hookItem })
            );
            await atAdopt;
            const hookDeleted = await realHarness.call(ownerHook.token, 'DELETE', '/account', { confirmEmail: ownerHook.user.email });
            const directive = await hookPromise;
            expect(hookDeleted.status).toBe(204);
            expect(directive).toEqual({ retryAfterSeconds: null, failure: null });
        } finally {
            releaseAdopt();
            adoptSpy.mockRestore();
            hookLockSpy.mockRestore();
        }
        await vi.waitFor(
            async () => {
                expect(liveItems.has(hookItem)).toBe(false);
                const left = await realHarness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
                expect(left.rows[0]?.total).toBe(0);
            },
            { timeout: 10_000, interval: 100 }
        );

        const foreignItem: string = crypto.randomUUID();
        liveItems.set(foreignItem, itemOf(foreignItem, crypto.randomUUID(), 'UPDATED', 'SUCCESS'));
        const foreignDirective = await runAsWorker(async () =>
            webhookApp.process({ event: 'item/created', eventId: 'evt-other-install', itemId: foreignItem })
        );
        expect(foreignDirective).toEqual({ retryAfterSeconds: null, failure: null });
        expect(liveItems.has(foreignItem)).toBe(true);
        const pendingForeign = await realHarness.pg.query<{ total: number }>(
            'SELECT count(*)::int AS total FROM "BankPendingItemDeletions"'
        );
        expect(pendingForeign.rows[0]?.total).toBe(0);
    });
});

describe('bank pending item deletions migration', () => {
    let isolated: IsolatedDatabase;
    let pg: Client;
    let db: Kysely<unknown>;

    beforeAll(async () => {
        isolated = await createIsolatedDatabase('bank_pending_deletions_migration');
        pg = new Client({ connectionString: isolated.url });
        await pg.connect();
        db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: isolated.url }) }) });
    });

    afterAll(async () => {
        await db.destroy();
        await pg.end();
        await isolated.drop();
    });

    it('cria tabela sem companyId, reverte no down e reaplica no up mantendo unicidade por conexão e item', async () => {
        const columns = await pg.query<{ column_name: string }>(
            `SELECT column_name FROM information_schema.columns WHERE table_name = 'BankPendingItemDeletions'`
        );
        expect(columns.rows.map((row) => row.column_name)).not.toContain('companyId');

        await db.transaction().execute((trx) => down(trx));
        const gone = await pg.query<{ exists: string | null }>(`SELECT to_regclass('"BankPendingItemDeletions"') AS exists`);
        expect(gone.rows[0]?.exists).toBeNull();

        await db.transaction().execute((trx) => up(trx));
        const indexes = await pg.query<{ indexname: string }>(
            `SELECT indexname FROM pg_indexes WHERE tablename = 'BankPendingItemDeletions'`
        );
        expect(indexes.rows.map((row) => row.indexname)).toContain('BankPendingItemDeletions_lastAttemptAt_createdAt_idx');
        const id1: string = crypto.randomUUID();
        const connId: string = crypto.randomUUID();
        const itemId: string = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "BankPendingItemDeletions" ("id", "connectionId", "externalItemId", "reason") VALUES ($1, $2, $3, 'disconnected')`,
            [id1, connId, itemId]
        );
        await expect(
            pg.query(
                `INSERT INTO "BankPendingItemDeletions" ("id", "connectionId", "externalItemId", "reason") VALUES ($1, $2, $3, 'disconnected')`,
                [crypto.randomUUID(), connId, itemId]
            )
        ).rejects.toMatchObject({ code: '23505' });
    });
});
