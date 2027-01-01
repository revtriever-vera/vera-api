import { createHmac } from 'node:crypto';
import { Kysely, PostgresDialect } from 'kysely';
import { Client, Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';
import { down, up } from '../../migrations/20261231100000_allow-webhook-trigger-on-bank-sync-runs';
import { AppContext } from '../../src/core/context/app-context.port';
import { LogService } from '../../src/core/observability/log.service';
import { RedisConnection } from '../../src/core/queue/redis.connection';
import { ConnectionSyncApplication } from '../../src/modules/bank-connections/application/connection-sync.application';
import { MalvoWebhookApplication } from '../../src/modules/bank-connections/application/malvo-webhook.application';
import { BankConnectionDomain } from '../../src/modules/bank-connections/domain/bank-connection.domain';
import { MalvoSession } from '../../src/modules/bank-connections/drivers/malvo-session';
import { MalvoUnavailableError } from '../../src/modules/bank-connections/ports/malvo-client.errors';
import {
    MalvoAccount,
    MalvoClientPort,
    MalvoConnector,
    MalvoItem,
    MalvoTransaction
} from '../../src/modules/bank-connections/ports/malvo-client.port';
import { MalvoWebhookVerifierService } from '../../src/modules/bank-connections/services/malvo-webhook-verifier.service';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { MESSAGE_TYPES, QUEUES } from '../../src/shared/constants/queues.constants';
import { DateUtil } from '../../src/shared/utils/date.util';
import { Account, AllocationHarness } from './support/allocation-harness';
import { createIsolatedDatabase, IsolatedDatabase } from './support/isolated-database';
import { CapturingPublisher, PublishedMessage } from './support/queue';

const WEBHOOK_PATH: string = '/webhooks/malvo';
const CONNECTIONS_PATH: string = '/spending/connections';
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
const WEBHOOK_SECRET: string = 'whsec_testsecret';
const DOC_TIMESTAMP: number = 1_700_000_000;
const DOC_BODY: string = '{"event":"item/created","eventId":"evt_1","link":"https://a.test/?x=1&y=2"}';
const DOC_V1: string = 'dcaf77c8756a00f70a8dd760e8c84b6d7f165f6ab0b697bfa3b13c240634e6f2';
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

function signBody(raw: string, at: Date = new Date(), secret: string = WEBHOOK_SECRET, extraV1?: string): string {
    const timestamp: number = Math.floor(at.getTime() / 1000);
    const digest: string = createHmac('sha256', secret)
        .update(`${String(timestamp)}.${raw}`)
        .digest('hex');
    return extraV1 === undefined ? `t=${String(timestamp)},v1=${digest}` : `t=${String(timestamp)},v1=${extraV1},v1=${digest}`;
}

function itemOf(id: string, clientUserId: string | null, status: string, executionStatus: string | null = 'SUCCESS'): MalvoItem {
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

describe('bank connections webhooks (MALVO_DRIVER=live)', () => {
    const savedEnv: Map<string, string | undefined> = new Map<string, string | undefined>();
    const publisher: CapturingPublisher = new CapturingPublisher();
    let harness: AllocationHarness;
    let client: MalvoClientPort;
    let webhookApp: MalvoWebhookApplication;
    let syncApp: ConnectionSyncApplication;
    let verifier: MalvoWebhookVerifierService;
    let connectionDomain: BankConnectionDomain;
    let getItemSpy: MockInstance<MalvoClientPort['getItem']>;
    let listAccountsSpy: MockInstance<MalvoClientPort['listAccounts']>;
    const liveItems: Map<string, MalvoItem> = new Map<string, MalvoItem>();
    const deletedItems: string[] = [];
    const accountsByItem: Map<string, readonly MalvoAccount[]> = new Map<string, readonly MalvoAccount[]>();
    const transactionsByAccount: Map<string, readonly MalvoTransaction[]> = new Map<string, readonly MalvoTransaction[]>();

    beforeAll(async () => {
        for (const key of SAVED_ENV_KEYS) {
            savedEnv.set(key, process.env[key]);
        }
        harness = await AllocationHarness.start('bank_webhooks', publisher, [], {
            MALVO_DRIVER: 'live',
            MALVO_CLIENT_ID: '3f9a1b2c-4d5e-4f60-8a9b-c2e1d3f4a5b6',
            MALVO_CLIENT_SECRET: 'live-client-secret-placeholder',
            MALVO_WEBHOOK_SECRET: WEBHOOK_SECRET,
            MALVO_WEBHOOK_BASE_URL: 'https://api.vera.example'
        });
        client = harness.app.get(MalvoClientPort, { strict: false });
        webhookApp = harness.app.get(MalvoWebhookApplication, { strict: false });
        syncApp = harness.app.get(ConnectionSyncApplication, { strict: false });
        verifier = harness.app.get(MalvoWebhookVerifierService, { strict: false });
        connectionDomain = harness.app.get(BankConnectionDomain, { strict: false });

        vi.spyOn(client, 'authenticate').mockResolvedValue(new MalvoSession('live-jwt'));
        vi.spyOn(client, 'listConnectors').mockResolvedValue([NUBANK_CONNECTOR]);
        getItemSpy = vi.spyOn(client, 'getItem').mockImplementation((_session, itemId) => Promise.resolve(liveItems.get(itemId) ?? null));
        vi.spyOn(client, 'deleteItem').mockImplementation((_session, itemId) => {
            deletedItems.push(itemId);
            liveItems.delete(itemId);
            return Promise.resolve();
        });
        listAccountsSpy = vi
            .spyOn(client, 'listAccounts')
            .mockImplementation((_session, itemId) => Promise.resolve(accountsByItem.get(itemId) ?? []));
        vi.spyOn(client, 'listTransactions').mockImplementation((_session, query) =>
            Promise.resolve({ items: transactionsByAccount.get(query.accountId) ?? [], next: null })
        );
    });

    beforeEach(() => {
        publisher.published.length = 0;
        publisher.removed.length = 0;
        getItemSpy.mockClear();
        listAccountsSpy.mockClear();
        liveItems.clear();
        deletedItems.length = 0;
        accountsByItem.clear();
        transactionsByAccount.clear();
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
        return harness.app.get(AppContext).run({ requestId: 'worker-webhook', locale: 'pt-BR' }, work);
    }

    async function postWebhook(raw: string, signature?: string): Promise<{ status: number; body: Record<string, unknown> }> {
        const headers: Record<string, string> = { 'content-type': 'application/json' };
        if (signature !== undefined) {
            headers['malvo-signature'] = signature;
        }
        const response = await harness.callText('POST', WEBHOOK_PATH, headers, raw);
        return { status: response.status, body: JSON.parse(response.text) as Record<string, unknown> };
    }

    it('valida HMAC sobre corpo cru (com múltiplos v1 e vetor da doc), recusa 401 e responde 200 sem efeito aos demais eventos', async () => {
        expect(verifier.refusalOf(DOC_BODY, `t=${String(DOC_TIMESTAMP)},v1=${DOC_V1}`, new Date(DOC_TIMESTAMP * 1000))).toBeNull();

        const itemId: string = crypto.randomUUID();
        const rawWithSpacing: string = `{  "event":  "item/updated",  "eventId":  "evt-raw-1",  "itemId":  "${itemId}"  }`;

        const missingSig = await postWebhook(rawWithSpacing);
        const wrongSig = await postWebhook(rawWithSpacing, signBody(rawWithSpacing, new Date(), 'whsec_errado'));
        const staleSig = await postWebhook(rawWithSpacing, signBody(rawWithSpacing, new Date(Date.now() - 301_000)));
        const validSig: string = signBody(rawWithSpacing, new Date(), WEBHOOK_SECRET, '0'.repeat(64));
        const accepted = await postWebhook(rawWithSpacing, validSig);
        const repeated = await postWebhook(rawWithSpacing, validSig);

        const ignoredRaw: string = JSON.stringify({ event: 'item/login_succeeded', eventId: 'evt-ign-1', itemId });
        const ignored = await postWebhook(ignoredRaw, signBody(ignoredRaw));

        expect(missingSig).toMatchObject({ status: 401, body: { type: 'connections.webhook_unauthorized' } });
        expect(wrongSig).toMatchObject({ status: 401, body: { type: 'connections.webhook_unauthorized' } });
        expect(staleSig).toMatchObject({ status: 401, body: { type: 'connections.webhook_unauthorized' } });
        expect(accepted).toEqual({ status: 200, body: { received: true } });
        expect(repeated).toEqual({ status: 200, body: { received: true } });
        expect(ignored).toEqual({ status: 200, body: { received: true } });
        expect(getItemSpy).not.toHaveBeenCalled();

        const queued: PublishedMessage[] = publisher.published.filter(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsWebhookReceived
        );
        expect(queued).toHaveLength(2);
        expect(queued.every((entry) => entry.queue === QUEUES.bankConnections)).toBe(true);
        expect(queued.map((entry) => entry.options?.jobId)).toEqual(['bank-webhook-evt-raw-1', 'bank-webhook-evt-raw-1']);
    });

    it('adota Item de criação incerta, conclui autorização, grava sync com gatilho webhook sem descartar na mesma hora e sem duplicar', async () => {
        const owner: Account = await harness.signUp('webhook-adota');
        const connId: string = crypto.randomUUID();
        const itemId: string = crypto.randomUUID();
        const accountId: string = `acc-${crypto.randomUUID()}`;
        const requestedAt: Date = new Date();
        await harness.pg.query(
            `INSERT INTO "BankConnections"
               ("id", "companyId", "provider", "externalItemId", "connectorId", "connectorName", "status", "authorizationRequestedAt")
             VALUES ($1, $2, 'malvo', NULL, 612, 'Nubank', 'awaiting_authorization', $3)`,
            [connId, owner.company.id, requestedAt]
        );
        liveItems.set(itemId, itemOf(itemId, connId, 'UPDATED', 'SUCCESS'));
        accountsByItem.set(itemId, [
            {
                id: accountId,
                type: 'BANK',
                subtype: 'CHECKING_ACCOUNT',
                name: 'Conta Corrente',
                marketingName: null,
                number: '4321',
                currencyCode: 'BRL'
            }
        ]);
        transactionsByAccount.set(accountId, [
            {
                id: 'tx-wh-1',
                accountId,
                date: DateUtil.todayInBrazil(),
                description: 'PADARIA WEBHOOK',
                descriptionRaw: null,
                amount: -25.5,
                currencyCode: 'BRL',
                amountInAccountCurrency: null,
                status: 'POSTED',
                categoryId: null,
                paymentData: null,
                merchant: null,
                installmentNumber: null,
                installmentTotal: null
            }
        ]);

        const createdRaw: string = JSON.stringify({ event: 'item/created', eventId: 'evt-adopt-1', itemId });
        expect((await postWebhook(createdRaw, signBody(createdRaw))).status).toBe(200);
        const webhookMsg: PublishedMessage | undefined = publisher.published.find(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsWebhookReceived
        );
        await runAsWorker(async () => webhookApp.process(webhookMsg?.payload));

        const afterAdopt = await harness.pg.query<{ externalItemId: string | null; status: string }>(
            'SELECT "externalItemId", "status" FROM "BankConnections" WHERE "id" = $1',
            [connId]
        );
        expect(afterAdopt.rows[0]).toEqual({ externalItemId: itemId, status: 'active' });
        expect(publisher.removed).toHaveLength(4);
        expect(
            publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested).map((entry) => entry.payload)
        ).toEqual([{ connectionId: connId, companyId: owner.company.id, trigger: 'initial' }]);

        publisher.published.length = 0;
        const firstUpdateRaw: string = JSON.stringify({ event: 'item/updated', eventId: 'evt-sync-1', itemId });
        const secondUpdateRaw: string = JSON.stringify({ event: 'item/updated', eventId: 'evt-sync-2', itemId });
        await postWebhook(firstUpdateRaw, signBody(firstUpdateRaw));
        await postWebhook(secondUpdateRaw, signBody(secondUpdateRaw));
        const updateWebhooks: PublishedMessage[] = publisher.published.filter(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsWebhookReceived
        );
        for (const msg of updateWebhooks) {
            await runAsWorker(async () => webhookApp.process(msg.payload));
        }

        const syncJobs: PublishedMessage[] = publisher.published.filter(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested
        );
        expect(syncJobs.map((entry) => entry.options?.jobId)).toEqual([
            `bank-sync-${connId}-webhook-evt-sync-1`,
            `bank-sync-${connId}-webhook-evt-sync-2`
        ]);
        for (const syncJob of syncJobs) {
            await runAsWorker(async () => syncApp.handle(syncJob.payload));
        }
        await runAsWorker(async () => syncApp.handle(syncJobs[0]?.payload));

        const runs = await harness.pg.query<{ trigger: string; status: string }>(
            'SELECT "trigger", "status" FROM "BankSyncRuns" WHERE "connectionId" = $1',
            [connId]
        );
        expect(runs.rows.length).toBeGreaterThanOrEqual(2);
        expect(runs.rows.every((row) => row.trigger === 'webhook' && row.status === 'succeeded')).toBe(true);
        const transactions = await harness.pg.query<{ total: number }>(
            'SELECT count(*)::int AS total FROM "Transactions" WHERE "companyId" = $1 AND "deletedAt" IS NULL',
            [owner.company.id]
        );
        expect(transactions.rows[0]?.total).toBe(1);
    });

    it('atualiza estado em item/error e item/deleted respeitando versão, exclui órfãos sem Item e nunca troca Item gravado', async () => {
        const owner: Account = await harness.signUp('webhook-estados');
        const activeId: string = crypto.randomUUID();
        const activeItemId: string = crypto.randomUUID();
        const otherItemId: string = crypto.randomUUID();
        const expiredUnboundId: string = crypto.randomUUID();
        const expiredOrphanItemId: string = crypto.randomUUID();
        const deletedUnboundId: string = crypto.randomUUID();
        const deletedOrphanItemId: string = crypto.randomUUID();
        const unknownItemId: string = crypto.randomUUID();
        const versionOne: Date = new Date('2026-12-31T08:00:00.000Z');
        const versionTwo: Date = new Date('2026-12-31T09:00:00.000Z');

        await harness.pg.query(
            `INSERT INTO "BankConnections"
               ("id", "companyId", "provider", "externalItemId", "connectorId", "connectorName", "status", "authorizationRequestedAt")
             VALUES ($1, $2, 'malvo', $3, 612, 'Nubank', 'active', $4),
                    ($5, $2, 'malvo', NULL, 201, 'Itaú', 'expired', $4)`,
            [activeId, owner.company.id, activeItemId, versionOne, expiredUnboundId]
        );
        await harness.pg.query(
            `INSERT INTO "BankConnections"
               ("id", "companyId", "provider", "externalItemId", "connectorId", "connectorName", "status", "deletedAt")
             VALUES ($1, $2, 'malvo', NULL, 202, 'Banco X', 'disconnected', now())`,
            [deletedUnboundId, owner.company.id]
        );

        liveItems.set(otherItemId, itemOf(otherItemId, activeId, 'UPDATED'));
        await runAsWorker(async () => webhookApp.process({ event: 'item/updated', eventId: 'evt-swap', itemId: otherItemId }));
        expect(
            (
                await harness.pg.query<{ externalItemId: string }>('SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1', [
                    activeId
                ])
            ).rows[0]?.externalItemId
        ).toBe(activeItemId);

        liveItems.set(activeItemId, itemOf(activeItemId, activeId, 'LOGIN_ERROR', 'LOGIN_ERROR'));
        await runAsWorker(async () => webhookApp.process({ event: 'item/error', eventId: 'evt-err', itemId: activeItemId }));
        expect(
            (
                await harness.pg.query<{ status: string; statusReason: string | null }>(
                    'SELECT "status", "statusReason" FROM "BankConnections" WHERE "id" = $1',
                    [activeId]
                )
            ).rows[0]
        ).toEqual({ status: 'needs_attention', statusReason: 'login_error' });

        const originalFind = connectionDomain.findIncludingDeleted.bind(connectionDomain);
        const raceSpy = vi.spyOn(connectionDomain, 'findIncludingDeleted').mockImplementationOnce(async (id) => {
            const snapshot = await originalFind(id);
            await harness.pg.query(
                `UPDATE "BankConnections" SET "status" = 'awaiting_authorization', "statusReason" = NULL, "authorizationRequestedAt" = $2 WHERE "id" = $1`,
                [activeId, versionTwo]
            );
            return snapshot;
        });
        try {
            await runAsWorker(async () => webhookApp.process({ event: 'item/error', eventId: 'evt-err-stale', itemId: activeItemId }));
        } finally {
            raceSpy.mockRestore();
        }
        expect(
            (await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [activeId])).rows[0]
                ?.status
        ).toBe('awaiting_authorization');

        liveItems.delete(activeItemId);
        await runAsWorker(async () => webhookApp.process({ event: 'item/deleted', eventId: 'evt-del', itemId: activeItemId }));
        expect(
            (
                await harness.pg.query<{ status: string; statusReason: string | null }>(
                    'SELECT "status", "statusReason" FROM "BankConnections" WHERE "id" = $1',
                    [activeId]
                )
            ).rows[0]
        ).toEqual({ status: 'revoked', statusReason: 'item_not_found' });

        liveItems.set(expiredOrphanItemId, itemOf(expiredOrphanItemId, expiredUnboundId, 'UPDATED'));
        liveItems.set(deletedOrphanItemId, itemOf(deletedOrphanItemId, deletedUnboundId, 'UPDATED'));
        liveItems.set(unknownItemId, itemOf(unknownItemId, crypto.randomUUID(), 'UPDATED'));
        await runAsWorker(async () => webhookApp.process({ event: 'item/created', eventId: 'evt-o1', itemId: expiredOrphanItemId }));
        await runAsWorker(async () => webhookApp.process({ event: 'item/created', eventId: 'evt-o2', itemId: deletedOrphanItemId }));
        await runAsWorker(async () => webhookApp.process({ event: 'item/created', eventId: 'evt-u1', itemId: unknownItemId }));

        expect(deletedItems).toEqual(expect.arrayContaining([expiredOrphanItemId, deletedOrphanItemId]));
        expect(deletedItems).not.toContain(unknownItemId);
        expect(deletedItems).not.toContain(otherItemId);
    });

    it.each([
        ['item/updated', 'UPDATED', 'SUCCESS', 'active', null, 1],
        ['item/error', 'LOGIN_ERROR', 'USER_AUTHORIZATION_NOT_GRANTED', 'needs_attention', 'login_error', 0]
    ] as const)(
        'trava da conexão faz aviso %s (%s) durante POST /spending/connections ceder sem excluir Item e concluir na reentrega',
        async (event, itemStatus, executionStatus, expectedStatus, expectedReason, expectedSyncCount) => {
            const owner: Account = await harness.signUp(`webhook-early-${itemStatus.toLowerCase()}`);
            const authUrl: string = `https://bank.example/oauth/early-${itemStatus.toLowerCase()}`;
            let createdItemId: string = '';
            let deliveredStatus: number = 0;
            let earlyDirective: unknown = null;
            let queuedPayload: unknown = null;
            const createSpy = vi.spyOn(client, 'createItem').mockImplementationOnce(async (_session, input) => {
                createdItemId = crypto.randomUUID();
                const item: MalvoItem = itemOf(createdItemId, input.clientUserId, itemStatus, executionStatus);
                liveItems.set(createdItemId, item);
                const raw: string = JSON.stringify({ event, eventId: `evt-early-${createdItemId}`, itemId: createdItemId });
                const delivered = await postWebhook(raw, signBody(raw));
                deliveredStatus = delivered.status;
                queuedPayload = publisher.published
                    .filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsWebhookReceived)
                    .at(-1)?.payload;
                earlyDirective = await runAsWorker(async () => webhookApp.process(queuedPayload));
                return { item, authorizationUrl: authUrl };
            });
            try {
                const response = await harness.call<{
                    connection: { id: string; status: string; statusReason: string | null };
                    authorizationUrl: string | null;
                }>(owner.token, 'POST', CONNECTIONS_PATH, { connectorId: NUBANK_CONNECTOR.id, cpf: '529.982.247-25' });

                expect(deliveredStatus).toBe(200);
                expect(earlyDirective).toEqual({ retryAfterSeconds: 10, failure: null });
                expect(response.status).toBe(201);
                expect(response.body.authorizationUrl).toBe(authUrl);
                expect(response.body.connection.status).toBe('awaiting_authorization');
                expect(deletedItems).toHaveLength(0);

                const retryDirective = await runAsWorker(async () => webhookApp.process(queuedPayload));
                expect(retryDirective).toEqual({ retryAfterSeconds: null, failure: null });
                expect(deletedItems).toHaveLength(0);

                const stored = await harness.pg.query<{
                    externalItemId: string | null;
                    status: string;
                    statusReason: string | null;
                    deletedAt: Date | null;
                }>('SELECT "externalItemId", "status", "statusReason", "deletedAt" FROM "BankConnections" WHERE "id" = $1', [
                    response.body.connection.id
                ]);
                expect(stored.rows[0]).toEqual({
                    externalItemId: createdItemId,
                    status: expectedStatus,
                    statusReason: expectedReason,
                    deletedAt: null
                });
                const syncJobs: PublishedMessage[] = publisher.published.filter(
                    (entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested
                );
                expect(syncJobs).toHaveLength(expectedSyncCount);
            } finally {
                createSpy.mockRestore();
            }
        }
    );

    it('importação que termina depois de item/deleted não reativa a conexão revogada nem grava lastSyncAt, mas recupera needs_attention', async () => {
        const owner: Account = await harness.signUp('webhook-sync-revoked');
        const activeId: string = crypto.randomUUID();
        const activeItemId: string = crypto.randomUUID();
        const activeAccountId: string = `acc-${crypto.randomUUID()}`;
        const recoverId: string = crypto.randomUUID();
        const recoverItemId: string = crypto.randomUUID();
        const requestedAt: Date = new Date('2026-12-31T08:00:00.000Z');

        await harness.pg.query(
            `INSERT INTO "BankConnections"
               ("id", "companyId", "provider", "externalItemId", "connectorId", "connectorName", "status", "statusReason", "authorizationRequestedAt")
             VALUES ($1, $2, 'malvo', $3, 612, 'Nubank', 'active', NULL, $4),
                    ($5, $2, 'malvo', $6, 201, 'Itaú', 'needs_attention', 'login_error', $4)`,
            [activeId, owner.company.id, activeItemId, requestedAt, recoverId, recoverItemId]
        );
        liveItems.set(activeItemId, itemOf(activeItemId, activeId, 'UPDATED', 'SUCCESS'));
        liveItems.set(recoverItemId, itemOf(recoverItemId, recoverId, 'UPDATED', 'SUCCESS'));
        accountsByItem.set(activeItemId, [
            {
                id: activeAccountId,
                type: 'BANK',
                subtype: 'CHECKING_ACCOUNT',
                name: 'Conta Corrente',
                marketingName: null,
                number: '4321',
                currencyCode: 'BRL'
            }
        ]);
        transactionsByAccount.set(activeAccountId, [
            {
                id: 'tx-mid-del-1',
                accountId: activeAccountId,
                date: DateUtil.todayInBrazil(),
                description: 'MERCADO CORRIDA',
                descriptionRaw: null,
                amount: -19.9,
                currencyCode: 'BRL',
                amountInAccountCurrency: null,
                status: 'POSTED',
                categoryId: null,
                paymentData: null,
                merchant: null,
                installmentNumber: null,
                installmentTotal: null
            }
        ]);

        listAccountsSpy.mockImplementationOnce(async (_session, targetItemId) => {
            const accounts = accountsByItem.get(targetItemId) ?? [];
            liveItems.delete(targetItemId);
            await runAsWorker(async () =>
                webhookApp.process({ event: 'item/deleted', eventId: 'evt-del-mid-sync-int', itemId: targetItemId })
            );
            return accounts;
        });

        await runAsWorker(async () => syncApp.handle({ connectionId: activeId, companyId: owner.company.id, trigger: 'daily' }));
        await runAsWorker(async () => syncApp.handle({ connectionId: recoverId, companyId: owner.company.id, trigger: 'daily' }));

        const revokedRow = await harness.pg.query<{
            status: string;
            statusReason: string | null;
            lastSyncAt: Date | null;
            lastSuccessAt: Date | null;
        }>('SELECT "status", "statusReason", "lastSyncAt", "lastSuccessAt" FROM "BankConnections" WHERE "id" = $1', [activeId]);
        expect(revokedRow.rows[0]).toEqual({
            status: 'revoked',
            statusReason: 'item_not_found',
            lastSyncAt: null,
            lastSuccessAt: null
        });

        const recoveredRow = await harness.pg.query<{
            status: string;
            statusReason: string | null;
            lastSuccessAt: Date | null;
        }>('SELECT "status", "statusReason", "lastSuccessAt" FROM "BankConnections" WHERE "id" = $1', [recoverId]);
        expect(recoveredRow.rows[0]).toMatchObject({
            status: 'active',
            statusReason: null,
            lastSuccessAt: expect.any(Date)
        });
    });

    it.each([
        ['active', null],
        ['needs_attention', 'outdated'],
        ['needs_attention', 'login_error']
    ] as const)(
        'importação iniciada em %s/%s que lê UPDATED grava o estado antes de coletar e não sobrescreve item/error no meio',
        async (initialStatus, initialReason) => {
            const owner: Account = await harness.signUp(`webhook-sync-err-${initialStatus}-${String(initialReason)}`.replaceAll('_', '-'));
            const connId: string = crypto.randomUUID();
            const itemId: string = crypto.randomUUID();
            const accountId: string = `acc-${crypto.randomUUID()}`;
            const requestedAt: Date = new Date('2026-12-31T08:00:00.000Z');

            await harness.pg.query(
                `INSERT INTO "BankConnections"
                   ("id", "companyId", "provider", "externalItemId", "connectorId", "connectorName", "status", "statusReason", "authorizationRequestedAt")
                 VALUES ($1, $2, 'malvo', $3, 612, 'Nubank', $4, $5, $6)`,
                [connId, owner.company.id, itemId, initialStatus, initialReason, requestedAt]
            );
            liveItems.set(itemId, itemOf(itemId, connId, 'UPDATED', 'SUCCESS'));
            accountsByItem.set(itemId, [
                {
                    id: accountId,
                    type: 'BANK',
                    subtype: 'CHECKING_ACCOUNT',
                    name: 'Conta Corrente',
                    marketingName: null,
                    number: '4321',
                    currencyCode: 'BRL'
                }
            ]);
            transactionsByAccount.set(accountId, [
                {
                    id: `tx-mid-err-${connId}`,
                    accountId,
                    date: DateUtil.todayInBrazil(),
                    description: 'MERCADO ERRO',
                    descriptionRaw: null,
                    amount: -12.5,
                    currencyCode: 'BRL',
                    amountInAccountCurrency: null,
                    status: 'POSTED',
                    categoryId: null,
                    paymentData: null,
                    merchant: null,
                    installmentNumber: null,
                    installmentTotal: null
                }
            ]);

            listAccountsSpy.mockImplementationOnce(async (_session, targetItemId) => {
                const accounts = accountsByItem.get(targetItemId) ?? [];
                liveItems.set(targetItemId, itemOf(targetItemId, connId, 'LOGIN_ERROR', 'LOGIN_ERROR'));
                await runAsWorker(async () =>
                    webhookApp.process({ event: 'item/error', eventId: `evt-err-mid-${connId}`, itemId: targetItemId })
                );
                return accounts;
            });

            await runAsWorker(async () => syncApp.handle({ connectionId: connId, companyId: owner.company.id, trigger: 'webhook' }));

            const row = await harness.pg.query<{
                status: string;
                statusReason: string | null;
                providerStatus: string | null;
            }>('SELECT "status", "statusReason", "providerStatus" FROM "BankConnections" WHERE "id" = $1', [connId]);
            expect(row.rows[0]).toEqual({
                status: 'needs_attention',
                statusReason: 'login_error',
                providerStatus: 'LOGIN_ERROR'
            });
        }
    );

    it('503 na criação libera nova tentativa 201 e aviso atrasado do Item antigo exclui só o órfão sem mexer na conexão nova', async () => {
        const owner: Account = await harness.signUp('webhook-503-retry');
        const orphanItemId: string = crypto.randomUUID();
        const freshItemId: string = crypto.randomUUID();
        let failedConnId: string = '';
        const createSpy = vi
            .spyOn(client, 'createItem')
            .mockImplementationOnce((_session, input) => {
                failedConnId = input.clientUserId;
                liveItems.set(orphanItemId, itemOf(orphanItemId, input.clientUserId, 'UPDATED', 'SUCCESS'));
                return Promise.reject(new MalvoUnavailableError('timeout', null, null));
            })
            .mockImplementationOnce((_session, input) => {
                const freshItem: MalvoItem = itemOf(freshItemId, input.clientUserId, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING');
                liveItems.set(freshItemId, freshItem);
                return Promise.resolve({ item: freshItem, authorizationUrl: 'https://bank.example/oauth/retry-ok' });
            });

        try {
            const failed = await harness.call<{ type: string }>(owner.token, 'POST', CONNECTIONS_PATH, {
                connectorId: NUBANK_CONNECTOR.id,
                cpf: '529.982.247-25'
            });
            expect(failed).toMatchObject({ status: 503, body: { type: 'connections.provider_unavailable' } });
            expect(publisher.removed).toHaveLength(4);
            const overviewAfterFail = await harness.call<{ connections: { id: string }[] }>(owner.token, 'GET', CONNECTIONS_PATH);
            expect(overviewAfterFail.body.connections).toEqual([]);

            const retried = await harness.call<{
                connection: { id: string; status: string };
                authorizationUrl: string | null;
            }>(owner.token, 'POST', CONNECTIONS_PATH, {
                connectorId: NUBANK_CONNECTOR.id,
                cpf: '529.982.247-25'
            });
            expect(retried.status).toBe(201);
            expect(retried.body.authorizationUrl).toBe('https://bank.example/oauth/retry-ok');
            expect(retried.body.connection.id).not.toBe(failedConnId);
            expect(retried.body.connection.status).toBe('awaiting_authorization');

            publisher.published.length = 0;
            const lateRaw: string = JSON.stringify({ event: 'item/created', eventId: 'evt-late-503-int', itemId: orphanItemId });
            expect((await postWebhook(lateRaw, signBody(lateRaw))).status).toBe(200);
            const lateMsg: PublishedMessage | undefined = publisher.published.find(
                (entry) => entry.type === MESSAGE_TYPES.bankConnectionsWebhookReceived
            );
            expect(await runAsWorker(async () => webhookApp.process(lateMsg?.payload))).toEqual({
                retryAfterSeconds: null,
                failure: null
            });

            expect(deletedItems).toEqual([orphanItemId]);
            expect(liveItems.has(orphanItemId)).toBe(false);
            expect(liveItems.has(freshItemId)).toBe(true);
            expect(publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(0);

            const failedRow = await harness.pg.query<{
                externalItemId: string | null;
                status: string;
                deletedAt: Date | null;
            }>('SELECT "externalItemId", "status", "deletedAt" FROM "BankConnections" WHERE "id" = $1', [failedConnId]);
            expect(failedRow.rows[0]).toMatchObject({ externalItemId: null, status: 'disconnected' });
            expect(failedRow.rows[0]?.deletedAt).not.toBeNull();

            const freshRow = await harness.pg.query<{
                externalItemId: string | null;
                status: string;
                statusReason: string | null;
                deletedAt: Date | null;
            }>('SELECT "externalItemId", "status", "statusReason", "deletedAt" FROM "BankConnections" WHERE "id" = $1', [
                retried.body.connection.id
            ]);
            expect(freshRow.rows[0]).toEqual({
                externalItemId: freshItemId,
                status: 'awaiting_authorization',
                statusReason: null,
                deletedAt: null
            });

            const overviewAfterLate = await harness.call<{ connections: { id: string }[] }>(owner.token, 'GET', CONNECTIONS_PATH);
            expect(overviewAfterLate.body.connections.map((entry) => entry.id)).toEqual([retried.body.connection.id]);
        } finally {
            createSpy.mockRestore();
        }
    });

    it('aviso que adota Item antes de createItem devolver 503 preserva conexão e verificações e nova tentativa exclui o Item adotado', async () => {
        const owner: Account = await harness.signUp('webhook-adopt-before-503');
        const redis: RedisConnection = harness.app.get(RedisConnection, { strict: false });
        const adoptedItemId: string = crypto.randomUUID();
        const freshItemId: string = crypto.randomUUID();
        let firstConnId: string = '';
        const createSpy = vi
            .spyOn(client, 'createItem')
            .mockImplementationOnce(async (_session, input) => {
                firstConnId = input.clientUserId;
                liveItems.set(adoptedItemId, itemOf(adoptedItemId, input.clientUserId, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING'));
                await redis.connection.del(`bank-auth:connection:${input.clientUserId.toLowerCase()}`);
                await runAsWorker(async () =>
                    webhookApp.process({ event: 'item/created', eventId: `evt-adopt-503-${adoptedItemId}`, itemId: adoptedItemId })
                );
                throw new MalvoUnavailableError('timeout', null, null);
            })
            .mockImplementationOnce((_session, input) => {
                const freshItem: MalvoItem = itemOf(freshItemId, input.clientUserId, 'LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING');
                liveItems.set(freshItemId, freshItem);
                return Promise.resolve({ item: freshItem, authorizationUrl: 'https://bank.example/oauth/after-adopt' });
            });

        try {
            const failed = await harness.call<{ type: string }>(owner.token, 'POST', CONNECTIONS_PATH, {
                connectorId: NUBANK_CONNECTOR.id,
                cpf: '529.982.247-25'
            });
            expect(failed).toMatchObject({ status: 503, body: { type: 'connections.provider_unavailable' } });
            expect(publisher.removed).toHaveLength(0);

            const keptRow = await harness.pg.query<{
                externalItemId: string | null;
                status: string;
                deletedAt: Date | null;
            }>('SELECT "externalItemId", "status", "deletedAt" FROM "BankConnections" WHERE "id" = $1', [firstConnId]);
            expect(keptRow.rows[0]).toEqual({
                externalItemId: adoptedItemId,
                status: 'awaiting_authorization',
                deletedAt: null
            });

            const retried = await harness.call<{ connection: { id: string; status: string } }>(owner.token, 'POST', CONNECTIONS_PATH, {
                connectorId: NUBANK_CONNECTOR.id,
                cpf: '529.982.247-25'
            });
            expect(retried.status).toBe(201);
            expect(retried.body.connection.id).not.toBe(firstConnId);
            expect(deletedItems).toContain(adoptedItemId);
            expect(liveItems.has(adoptedItemId)).toBe(false);
            expect(liveItems.has(freshItemId)).toBe(true);
            expect(publisher.removed).toHaveLength(4);

            const overview = await harness.call<{ connections: { id: string }[] }>(owner.token, 'GET', CONNECTIONS_PATH);
            expect(overview.body.connections.map((entry) => entry.id)).toEqual([retried.body.connection.id]);
        } finally {
            createSpy.mockRestore();
        }
    });

    it('item/deleted após vencimento sem histórico mantém expired (ignorado) e com histórico marca revoked', async () => {
        const owner: Account = await harness.signUp('webhook-expired-deleted');
        const accounts: FinancialAccountService = harness.app.get(FinancialAccountService, { strict: false });
        const logService: LogService = harness.app.get(LogService, { strict: false });
        const noHistoryId: string = crypto.randomUUID();
        const noHistoryItemId: string = crypto.randomUUID();
        const withSuccessId: string = crypto.randomUUID();
        const withSuccessItemId: string = crypto.randomUUID();
        const withAccountId: string = crypto.randomUUID();
        const withAccountItemId: string = crypto.randomUUID();

        await harness.pg.query(
            `INSERT INTO "BankConnections"
               ("id", "companyId", "provider", "externalItemId", "connectorId", "connectorName", "status", "statusReason", "authorizationRequestedAt", "lastSuccessAt")
             VALUES ($1, $2, 'malvo', $3, 612, 'Nubank', 'expired', 'authorization_expired', now() - interval '2 hours', NULL),
                    ($4, $2, 'malvo', $5, 612, 'Nubank', 'expired', 'authorization_expired', now() - interval '2 hours', now() - interval '1 day'),
                    ($6, $2, 'malvo', $7, 612, 'Nubank', 'expired', 'authorization_expired', now() - interval '2 hours', NULL)`,
            [noHistoryId, owner.company.id, noHistoryItemId, withSuccessId, withSuccessItemId, withAccountId, withAccountItemId]
        );
        const linked = await harness.inCompany(owner.company.id, async () =>
            accounts.upsertProviderAccount({
                provider: 'malvo',
                externalId: `malvo:wh-exp-${withAccountId}`,
                kind: 'checking',
                name: 'Conta Vencida',
                currency: 'BRL'
            })
        );
        await harness.pg.query(
            'INSERT INTO "BankConnectionAccounts" ("id", "companyId", "connectionId", "accountId", "externalAccountId") VALUES (gen_random_uuid(), $1, $2, $3, $4)',
            [owner.company.id, withAccountId, linked.id, `ext-${withAccountId}`]
        );

        const infoSpy = vi.spyOn(logService, 'info');
        try {
            await runAsWorker(async () =>
                webhookApp.process({ event: 'item/deleted', eventId: 'evt-wh-exp-no-hist', itemId: noHistoryItemId })
            );
            await runAsWorker(async () =>
                webhookApp.process({ event: 'item/deleted', eventId: 'evt-wh-exp-success', itemId: withSuccessItemId })
            );
            await runAsWorker(async () =>
                webhookApp.process({ event: 'item/deleted', eventId: 'evt-wh-exp-account', itemId: withAccountItemId })
            );
            expect(infoSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    message: 'malvo webhook event ignored',
                    identifier: 'bank-connections-webhook',
                    meta: { event: 'item/deleted', eventId: 'evt-wh-exp-no-hist', reason: 'expired_without_history' }
                })
            );
        } finally {
            infoSpy.mockRestore();
        }

        const states = await harness.pg.query<{ id: string; status: string; statusReason: string | null }>(
            'SELECT "id", "status", "statusReason" FROM "BankConnections" WHERE "id" = ANY($1)',
            [[noHistoryId, withSuccessId, withAccountId]]
        );
        expect(states.rows.find((row) => row.id === noHistoryId)).toEqual({
            id: noHistoryId,
            status: 'expired',
            statusReason: 'authorization_expired'
        });
        expect(states.rows.find((row) => row.id === withSuccessId)).toEqual({
            id: withSuccessId,
            status: 'revoked',
            statusReason: 'item_not_found'
        });
        expect(states.rows.find((row) => row.id === withAccountId)).toEqual({
            id: withAccountId,
            status: 'revoked',
            statusReason: 'item_not_found'
        });
    });
});

describe('bank sync runs webhook trigger migration', () => {
    let isolated: IsolatedDatabase;
    let pg: Client;
    let db: Kysely<unknown>;
    let companyId: string;
    let connectionId: string;

    beforeAll(async () => {
        isolated = await createIsolatedDatabase('bank_sync_webhook_trigger');
        pg = new Client({ connectionString: isolated.url });
        await pg.connect();
        db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: isolated.url }) }) });
        companyId = crypto.randomUUID();
        connectionId = crypto.randomUUID();
        await pg.query('INSERT INTO "Companies" ("id", "name") VALUES ($1, $2)', [companyId, 'Migração Webhook']);
        await pg.query(
            `INSERT INTO "BankConnections" ("id", "companyId", "provider", "externalItemId", "status")
             VALUES ($1, $2, 'malvo', $3, 'active')`,
            [connectionId, companyId, crypto.randomUUID()]
        );
    });

    afterAll(async () => {
        await db.destroy();
        await pg.end();
        await isolated.drop();
    });

    async function insertRun(trigger: string): Promise<string> {
        const id: string = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "BankSyncRuns" ("id", "companyId", "connectionId", "trigger", "status")
             VALUES ($1, $2, $3, $4, 'succeeded')`,
            [id, companyId, connectionId, trigger]
        );
        return id;
    }

    it('aceita trigger webhook, bloqueia o down enquanto houver linhas webhook e permite reverter e reaplicar', async () => {
        const webhookRunId: string = await insertRun('webhook');

        await expect(db.transaction().execute((trx) => down(trx))).rejects.toThrow(/webhook/);

        await pg.query('DELETE FROM "BankSyncRuns" WHERE "id" = $1', [webhookRunId]);
        await db.transaction().execute((trx) => down(trx));
        await expect(insertRun('webhook')).rejects.toMatchObject({ code: '23514' });

        await db.transaction().execute((trx) => up(trx));
        const restoredId: string = await insertRun('webhook');
        const stored = await pg.query<{ trigger: string }>('SELECT "trigger" FROM "BankSyncRuns" WHERE "id" = $1', [restoredId]);
        expect(stored.rows[0]?.trigger).toBe('webhook');
    });
});
