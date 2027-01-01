import { Queue } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../src/core/context/app-context.port';
import { LogService } from '../../src/core/observability/log.service';
import { RedisConnection } from '../../src/core/queue/redis.connection';
import { ConnectionSyncApplication } from '../../src/modules/bank-connections/application/connection-sync.application';
import { ConnectionsApplication } from '../../src/modules/bank-connections/application/connections.application';
import { SyncFanoutApplication } from '../../src/modules/bank-connections/application/sync-fanout.application';
import {
    MOCK_CONNECTOR_FOREIGN,
    MOCK_CONNECTOR_ITAU,
    MOCK_CONNECTOR_NUBANK,
    MOCK_CONNECTOR_OFFLINE,
    MOCK_CONNECTOR_PASSWORD,
    MOCK_CONNECTOR_PJ,
    MOCK_CONNECTOR_SANDBOX,
    MOCK_CONNECTOR_SANDBOX_BANK,
    MockMalvoClientDriver
} from '../../src/modules/bank-connections/drivers/mock-malvo-client.driver';
import { MalvoUnavailableError } from '../../src/modules/bank-connections/ports/malvo-client.errors';
import { MalvoAccount, MalvoClientPort, MalvoTransaction } from '../../src/modules/bank-connections/ports/malvo-client.port';
import {
    AuthorizationCheckPublisherService,
    authorizationCheckJobId
} from '../../src/modules/bank-connections/services/authorization-check-publisher.service';
import { PendingItemDeletionDomain } from '../../src/modules/bank-connections/domain/pending-item-deletion.domain';
import { MalvoInstitutionsService } from '../../src/modules/bank-connections/services/malvo-institutions.service';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { bullPrefixFromEnvironment } from '../../src/shared/config/bull-prefix';
import { MESSAGE_TYPES, QUEUES } from '../../src/shared/constants/queues.constants';
import { DateUtil } from '../../src/shared/utils/date.util';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness } from './support/allocation-harness';
import { CapturingPublisher, PublishedMessage } from './support/queue';

const CONNECTIONS: string = '/spending/connections';
const VALID_CPF: string = '529.982.247-25';
const VALID_CPF_DIGITS: string = '52998224725';

interface InstitutionBody {
    readonly id: number;
    readonly name: string;
    readonly logoUrl: string | null;
    readonly availability: string;
}

interface InstitutionsBody {
    readonly institutions: InstitutionBody[];
}

interface ConnectionBody {
    readonly id: string;
    readonly itemIdHint: string;
    readonly connectorName: string | null;
    readonly institutionLogoUrl: string | null;
    readonly status: string;
    readonly statusReason: string | null;
}

interface AuthorizationBody {
    readonly connection: ConnectionBody;
    readonly authorizationUrl: string | null;
}

interface CheckBody {
    readonly connection: ConnectionBody;
}

interface OverviewBody {
    readonly connections: ConnectionBody[];
}

interface ProblemBody {
    readonly type: string;
}

describe('bank connections authorization', () => {
    const publisher: CapturingPublisher = new CapturingPublisher();
    let harness: AllocationHarness;
    let mockDriver: MockMalvoClientDriver;
    let client: MalvoClientPort;
    let institutions: MalvoInstitutionsService;
    let application: ConnectionsApplication;
    let syncApplication: ConnectionSyncApplication;
    let fanout: SyncFanoutApplication;

    beforeAll(async () => {
        harness = await AllocationHarness.start('bank_auth', publisher);
        mockDriver = harness.app.get(MockMalvoClientDriver, { strict: false });
        client = harness.app.get(MalvoClientPort, { strict: false });
        institutions = harness.app.get(MalvoInstitutionsService, { strict: false });
        application = harness.app.get(ConnectionsApplication, { strict: false });
        syncApplication = harness.app.get(ConnectionSyncApplication, { strict: false });
        fanout = harness.app.get(SyncFanoutApplication, { strict: false });
    });

    beforeEach(() => {
        publisher.published.length = 0;
        mockDriver.reset();
        institutions.invalidate();
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        await harness.stop();
    });

    async function runAsWorker<T>(work: () => Promise<T>): Promise<T> {
        return harness.app.get(AppContext).run({ requestId: 'worker-auth', locale: 'pt-BR' }, work);
    }

    it('lista instituições PF do Brasil sem citar o fornecedor, oculta sandbox por padrão e usa cache', async () => {
        const account: Account = await harness.signUp('instituicoes');
        const listSpy = vi.spyOn(client, 'listConnectors');
        try {
            const first = await harness.call<InstitutionsBody>(account.token, 'GET', `${CONNECTIONS}/institutions`);
            const second = await harness.call<InstitutionsBody>(account.token, 'GET', `${CONNECTIONS}/institutions`);

            expect(first.status).toBe(200);
            expect(second.body).toEqual(first.body);
            expect(listSpy).toHaveBeenCalledTimes(1);
            const ids: number[] = first.body.institutions.map((entry) => entry.id);
            expect(ids).toEqual([MOCK_CONNECTOR_OFFLINE, MOCK_CONNECTOR_ITAU, MOCK_CONNECTOR_NUBANK]);
            expect(ids).not.toContain(MOCK_CONNECTOR_SANDBOX);
            expect(ids).not.toContain(MOCK_CONNECTOR_SANDBOX_BANK);
            expect(ids).not.toContain(MOCK_CONNECTOR_PJ);
            expect(ids).not.toContain(MOCK_CONNECTOR_FOREIGN);
            expect(ids).not.toContain(MOCK_CONNECTOR_PASSWORD);
            expect(JSON.stringify(first.body).toLowerCase()).not.toContain('malvo');
            expect(JSON.stringify(first.body).toLowerCase()).not.toContain('pluggy');
        } finally {
            listSpy.mockRestore();
        }
    });

    it('inicia conexão em awaiting_authorization, nunca persiste ou loga CPF/URL, e sai só ao reler o Item', async () => {
        const owner: Account = await harness.signUp('fluxo');
        const secretUrl: string = 'https://bank.example/oauth/authorize?oneTime=secret-998877';
        mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING',
            authorizationUrl: secretUrl
        });
        const logCalls: unknown[] = [];
        const logService: LogService = harness.app.get(LogService, { strict: false });
        const infoSpy = vi.spyOn(logService, 'info').mockImplementation((entry) => {
            logCalls.push(entry);
        });
        const warnSpy = vi.spyOn(logService, 'warn').mockImplementation((entry) => {
            logCalls.push(entry);
        });

        const started = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });

        expect(started.status).toBe(201);
        expect(started.body.authorizationUrl).toBe(secretUrl);
        expect(started.body.connection.status).toBe('awaiting_authorization');
        expect(JSON.stringify(started.body)).not.toContain(VALID_CPF);
        expect(JSON.stringify(started.body)).not.toContain(VALID_CPF_DIGITS);

        const connectionId: string = started.body.connection.id;
        const dbRow = await harness.pg.query<{ externalItemId: string | null; connectorId: number | null; status: string }>(
            'SELECT "externalItemId", "connectorId", "status" FROM "BankConnections" WHERE "id" = $1',
            [connectionId]
        );
        expect(dbRow.rows[0]).toMatchObject({ connectorId: MOCK_CONNECTOR_NUBANK, status: 'awaiting_authorization' });
        const externalItemId: string = dbRow.rows[0]?.externalItemId ?? '';
        expect(externalItemId.length).toBeGreaterThan(0);

        const scheduledChecks: PublishedMessage[] = publisher.published.filter(
            (message) => message.type === MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested
        );
        expect(scheduledChecks.map((message) => message.options?.delayMs)).toEqual([120_000, 600_000, 1_800_000, 3_600_000]);

        expect((await harness.call<ProblemBody>(owner.token, 'POST', `${CONNECTIONS}/${connectionId}/sync`)).status).toBe(422);
        await runAsWorker(async () => fanout.handleTick());
        expect(publisher.published.filter((message) => message.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(0);

        const waitingCheck = await harness.call<CheckBody>(owner.token, 'POST', `${CONNECTIONS}/${connectionId}/check`);
        expect(waitingCheck.status).toBe(200);
        expect(waitingCheck.body.connection.status).toBe('awaiting_authorization');

        mockDriver.registerItem({
            id: externalItemId,
            clientUserId: connectionId,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });
        const readyCheck = await harness.call<CheckBody>(owner.token, 'POST', `${CONNECTIONS}/${connectionId}/check`);
        const secondCheck = await harness.call<CheckBody>(owner.token, 'POST', `${CONNECTIONS}/${connectionId}/check`);

        expect(readyCheck.status).toBe(200);
        expect(readyCheck.body.connection.status).toBe('active');
        expect(secondCheck.body.connection.status).toBe('active');
        const initialSyncJobs: PublishedMessage[] = publisher.published.filter(
            (message) => message.type === MESSAGE_TYPES.bankConnectionsSyncRequested
        );
        expect(new Set(initialSyncJobs.map((message) => message.options?.jobId)).size).toBe(1);

        const serializedAudit: string = JSON.stringify({ logs: logCalls, queue: publisher.published, db: dbRow.rows });
        expect(serializedAudit).not.toContain(VALID_CPF);
        expect(serializedAudit).not.toContain(VALID_CPF_DIGITS);
        expect(serializedAudit).not.toContain(secretUrl);
        expect(serializedAudit).not.toContain('secret-998877');
        infoSpy.mockRestore();
        warnSpy.mockRestore();
    });

    it('garante única conexão aguardando no banco, recomeço encerra o anterior e 503 na criação libera nova tentativa imediata', async () => {
        const owner: Account = await harness.signUp('unica-aguardando');
        const first = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        expect(first.status).toBe(201);
        const firstId: string = first.body.connection.id;
        const firstItem = await harness.pg.query<{ externalItemId: string }>(
            'SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1',
            [firstId]
        );
        const firstExternalItemId: string = firstItem.rows[0]?.externalItemId ?? '';

        await expect(
            harness.pg.query(
                `INSERT INTO "BankConnections" ("id", "companyId", "provider", "connectorId", "status")
                 VALUES ($1, $2, 'malvo', $3, 'awaiting_authorization')`,
                [crypto.randomUUID(), owner.company.id, MOCK_CONNECTOR_NUBANK]
            )
        ).rejects.toMatchObject({ code: '23505' });

        const restarted = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        expect(restarted.status).toBe(201);
        expect(restarted.body.connection.id).not.toBe(firstId);
        expect(mockDriver.deletedItemIds()).toContain(firstExternalItemId.toLowerCase());

        const timeoutSpy = vi.spyOn(client, 'createItem').mockRejectedValueOnce(new MalvoUnavailableError('timeout', null, null));
        const timedOut = await harness.call<ProblemBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_ITAU,
            cpf: VALID_CPF
        });
        timeoutSpy.mockRestore();
        expect(timedOut).toMatchObject({ status: 503, body: { type: 'connections.provider_unavailable' } });

        const failedItauRow = await harness.pg.query<{
            id: string;
            externalItemId: string | null;
            status: string;
            deletedAt: Date | null;
        }>(
            `SELECT "id", "externalItemId", "status", "deletedAt" FROM "BankConnections"
             WHERE "companyId" = $1 AND "connectorId" = $2`,
            [owner.company.id, MOCK_CONNECTOR_ITAU]
        );
        expect(failedItauRow.rows).toHaveLength(1);
        expect(failedItauRow.rows[0]).toMatchObject({ externalItemId: null, status: 'disconnected' });
        expect(failedItauRow.rows[0]?.deletedAt).not.toBeNull();
        expect((await harness.call<OverviewBody>(owner.token, 'GET', CONNECTIONS)).body.connections.map((entry) => entry.id)).toEqual([
            restarted.body.connection.id
        ]);

        const retried = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_ITAU,
            cpf: VALID_CPF
        });
        expect(retried.status).toBe(201);
        expect(retried.body.connection.id).not.toBe(failedItauRow.rows[0]?.id);
        expect(retried.body.connection.status).toBe('awaiting_authorization');

        const itauRow = await harness.pg.query<{ id: string; externalItemId: string | null; status: string }>(
            `SELECT "id", "externalItemId", "status" FROM "BankConnections"
             WHERE "companyId" = $1 AND "connectorId" = $2 AND "deletedAt" IS NULL`,
            [owner.company.id, MOCK_CONNECTOR_ITAU]
        );
        expect(itauRow.rows).toHaveLength(1);
        expect(itauRow.rows[0]).toMatchObject({ id: retried.body.connection.id, status: 'awaiting_authorization' });
        expect(itauRow.rows[0]?.externalItemId).not.toBeNull();
    });

    it('expira após a última verificação agendada (60 min) e reauthorize renova sempre o mesmo Item', async () => {
        const owner: Account = await harness.signUp('expira-renova');
        mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const started = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        const connectionId: string = started.body.connection.id;
        const storedItem = await harness.pg.query<{ externalItemId: string; authorizationRequestedAt: Date }>(
            'SELECT "externalItemId", "authorizationRequestedAt" FROM "BankConnections" WHERE "id" = $1',
            [connectionId]
        );
        const externalItemId: string = storedItem.rows[0]?.externalItemId ?? '';
        const requestedAtIso: string = storedItem.rows[0]?.authorizationRequestedAt.toISOString() ?? '';

        await runAsWorker(async () =>
            application.handleScheduledCheck({
                connectionId,
                companyId: owner.company.id,
                authorizationRequestedAt: requestedAtIso,
                stepMinutes: 60,
                final: true
            })
        );
        const afterExpiry = await harness.pg.query<{ status: string; statusReason: string | null }>(
            'SELECT "status", "statusReason" FROM "BankConnections" WHERE "id" = $1',
            [connectionId]
        );
        expect(afterExpiry.rows[0]).toEqual({ status: 'expired', statusReason: 'authorization_expired' });

        mockDriver.registerItem({
            id: externalItemId,
            clientUserId: connectionId,
            status: 'OUTDATED',
            reauthorizeUrl: 'https://bank.example/reauth?once=1',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS'
        });
        const createSpy = vi.spyOn(client, 'createItem');
        try {
            const renewed = await harness.call<AuthorizationBody>(owner.token, 'POST', `${CONNECTIONS}/${connectionId}/reauthorize`);

            expect(renewed.status).toBe(200);
            expect(renewed.body.authorizationUrl).toBe('https://bank.example/reauth?once=1');
            expect(renewed.body.connection.status).toBe('awaiting_authorization');
            expect(createSpy).not.toHaveBeenCalled();
        } finally {
            createSpy.mockRestore();
        }
        const afterReauth = await harness.pg.query<{ externalItemId: string }>(
            'SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1',
            [connectionId]
        );
        expect(afterReauth.rows[0]?.externalItemId).toBe(externalItemId);
    });

    it('aplica permissões (dono e editor passam, leitor 403), isola companies (404) e limita 5 inícios por hora (429)', async () => {
        const owner: Account = await harness.signUp('permissoes');
        const editor: Account = await asRole(harness, owner, 'editor');
        const viewer: Account = await asRole(harness, owner, 'viewer');
        const outsider: Account = await harness.signUp('outra-empresa');

        expect((await harness.call(viewer.token, 'GET', `${CONNECTIONS}/institutions`)).status).toBe(200);
        expect(
            (await harness.call<ProblemBody>(viewer.token, 'POST', CONNECTIONS, { connectorId: MOCK_CONNECTOR_NUBANK, cpf: VALID_CPF }))
                .status
        ).toBe(403);

        const editorStart = await harness.call<AuthorizationBody>(editor.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        expect(editorStart.status).toBe(201);
        const connectionId: string = editorStart.body.connection.id;

        expect((await harness.call(viewer.token, 'POST', `${CONNECTIONS}/${connectionId}/check`)).status).toBe(403);
        expect((await harness.call(viewer.token, 'POST', `${CONNECTIONS}/${connectionId}/reauthorize`)).status).toBe(403);
        expect((await harness.call(outsider.token, 'POST', `${CONNECTIONS}/${connectionId}/check`)).status).toBe(404);
        expect((await harness.call(outsider.token, 'POST', `${CONNECTIONS}/${connectionId}/reauthorize`)).status).toBe(404);
        expect(
            (await harness.call<ProblemBody>(owner.token, 'POST', CONNECTIONS, { connectorId: MOCK_CONNECTOR_NUBANK, cpf: '11111111111' }))
                .body.type
        ).toBe('connections.invalid_cpf');
        expect(
            (await harness.call<ProblemBody>(owner.token, 'POST', CONNECTIONS, { connectorId: MOCK_CONNECTOR_OFFLINE, cpf: VALID_CPF }))
                .status
        ).toBe(503);
        const unsupportedOwner: Account = await harness.signUp('conectores-rejeitados');
        expect(
            (
                await harness.call<ProblemBody>(unsupportedOwner.token, 'POST', CONNECTIONS, {
                    connectorId: MOCK_CONNECTOR_PASSWORD,
                    cpf: VALID_CPF
                })
            ).status
        ).toBe(404);
        expect(
            (
                await harness.call<ProblemBody>(unsupportedOwner.token, 'POST', CONNECTIONS, {
                    connectorId: MOCK_CONNECTOR_PJ,
                    cpf: VALID_CPF
                })
            ).status
        ).toBe(404);
        expect(
            (
                await harness.call<ProblemBody>(unsupportedOwner.token, 'POST', CONNECTIONS, {
                    connectorId: MOCK_CONNECTOR_SANDBOX,
                    cpf: VALID_CPF
                })
            ).status
        ).toBe(404);

        const rateOwner: Account = await harness.signUp('limite-inicio');
        const statuses: number[] = [];
        for (let attempt = 0; attempt < 6; attempt += 1) {
            const response = await harness.call(rateOwner.token, 'POST', CONNECTIONS, {
                connectorId: MOCK_CONNECTOR_NUBANK,
                cpf: VALID_CPF
            });
            statuses.push(response.status);
        }
        expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
        expect(
            (await harness.call(outsider.token, 'POST', CONNECTIONS, { connectorId: MOCK_CONNECTOR_NUBANK, cpf: VALID_CPF })).status
        ).toBe(201);
    });

    it('corridas no Postgres: dois inícios simultâneos geram um 201 e um 409, e desconexão na criação ou renovação devolve 404 sem URL', async () => {
        const racer: Account = await harness.signUp('corrida-inicio');
        const body: Record<string, unknown> = { connectorId: MOCK_CONNECTOR_NUBANK, cpf: VALID_CPF };

        const originalCreateForRace = client.createItem.bind(client);
        let markInCreate: () => void = () => undefined;
        const enteredCreate: Promise<void> = new Promise<void>((resolve) => {
            markInCreate = resolve;
        });
        let releaseCreate: () => void = () => undefined;
        const createGate: Promise<void> = new Promise<void>((resolve) => {
            releaseCreate = resolve;
        });
        const slowCreate = vi.spyOn(client, 'createItem').mockImplementationOnce(async (session, input) => {
            markInCreate();
            await createGate;
            return originalCreateForRace(session, input);
        });
        try {
            const firstStart = harness.call<AuthorizationBody>(racer.token, 'POST', CONNECTIONS, body);
            await enteredCreate;
            const secondStart = await harness.call<AuthorizationBody>(racer.token, 'POST', CONNECTIONS, body);
            releaseCreate();
            const firstResult = await firstStart;
            expect([firstResult.status, secondStart.status].sort((left, right) => left - right)).toEqual([201, 409]);
        } finally {
            releaseCreate();
            slowCreate.mockRestore();
        }

        const originalDeleteForRace = client.deleteItem.bind(client);
        let markInDelete: () => void = () => undefined;
        const enteredDelete: Promise<void> = new Promise<void>((resolve) => {
            markInDelete = resolve;
        });
        let releaseDelete: () => void = () => undefined;
        const deleteGate: Promise<void> = new Promise<void>((resolve) => {
            releaseDelete = resolve;
        });
        const slowDelete = vi.spyOn(client, 'deleteItem').mockImplementationOnce(async (session, targetItemId) => {
            markInDelete();
            await deleteGate;
            return originalDeleteForRace(session, targetItemId);
        });
        try {
            const firstRestart = harness.call<AuthorizationBody>(racer.token, 'POST', CONNECTIONS, body);
            await enteredDelete;
            const secondRestart = await harness.call<AuthorizationBody>(racer.token, 'POST', CONNECTIONS, body);
            releaseDelete();
            const firstRestartResult = await firstRestart;
            expect([firstRestartResult.status, secondRestart.status].sort((left, right) => left - right)).toEqual([201, 409]);
        } finally {
            releaseDelete();
            slowDelete.mockRestore();
        }

        const liveAwaiting = await harness.pg.query<{ total: number }>(
            `SELECT count(*)::int AS total FROM "BankConnections"
             WHERE "companyId" = $1 AND "deletedAt" IS NULL AND "status" = 'awaiting_authorization'`,
            [racer.company.id]
        );
        expect(liveAwaiting.rows[0]?.total).toBe(1);

        const dropper: Account = await harness.signUp('corrida-desconecta');
        mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            authorizationUrl: 'https://bank.example/orphan-never'
        });
        const originalCreate = client.createItem.bind(client);
        let orphanItemId: string = '';
        const createSpy = vi.spyOn(client, 'createItem').mockImplementationOnce(async (session, input) => {
            const created = await originalCreate(session, input);
            orphanItemId = created.item.id;
            await harness.call(dropper.token, 'DELETE', `${CONNECTIONS}/${input.clientUserId}`);
            return created;
        });
        try {
            const droppedStart = await harness.call<ProblemBody>(dropper.token, 'POST', CONNECTIONS, body);
            expect(droppedStart).toMatchObject({ status: 404, body: { type: 'connections.connection_not_found' } });
            expect(JSON.stringify(droppedStart.body)).not.toContain('orphan-never');
            expect(mockDriver.deletedItemIds()).toContain(orphanItemId.toLowerCase());
        } finally {
            createSpy.mockRestore();
        }

        const started = await harness.call<AuthorizationBody>(dropper.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_ITAU,
            cpf: VALID_CPF
        });
        const connId: string = started.body.connection.id;
        const itemRow = await harness.pg.query<{ externalItemId: string }>(
            'SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1',
            [connId]
        );
        const itemId: string = itemRow.rows[0]?.externalItemId ?? '';
        await harness.pg.query(
            `UPDATE "BankConnections" SET "status" = 'expired', "statusReason" = 'authorization_expired' WHERE "id" = $1`,
            [connId]
        );
        mockDriver.registerItem({
            id: itemId,
            clientUserId: connId,
            status: 'OUTDATED',
            reauthorizeUrl: 'https://bank.example/reauth-orphan',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS'
        });
        const originalReauth = client.reauthorizeItem.bind(client);
        const reauthSpy = vi.spyOn(client, 'reauthorizeItem').mockImplementationOnce(async (session, targetItemId, redirect) => {
            const renewed = await originalReauth(session, targetItemId, redirect);
            await harness.call(dropper.token, 'DELETE', `${CONNECTIONS}/${connId}`);
            return renewed;
        });
        try {
            const droppedReauth = await harness.call<ProblemBody>(dropper.token, 'POST', `${CONNECTIONS}/${connId}/reauthorize`);
            expect(droppedReauth).toMatchObject({ status: 404, body: { type: 'connections.connection_not_found' } });
            expect(JSON.stringify(droppedReauth.body)).not.toContain('reauth-orphan');
            expect(mockDriver.deletedItemIds()).not.toContain(itemId.toLowerCase());
            const queuedPending = await harness.pg.query<{ externalItemId: string; reason: string }>(
                'SELECT "externalItemId", "reason" FROM "BankPendingItemDeletions" WHERE "connectionId" = $1',
                [connId]
            );
            expect(queuedPending.rows).toEqual([{ externalItemId: itemId, reason: 'disconnected' }]);
        } finally {
            reauthSpy.mockRestore();
        }
    });

    it('histórico bloqueia recomeço com 409 sem duplicar gastos, ativa válida não renova e importação antiga não sobrescreve renovação', async () => {
        const owner: Account = await harness.signUp('historico-gasto');
        const started = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        const connId: string = started.body.connection.id;
        const stored = await harness.pg.query<{ externalItemId: string }>(
            'SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1',
            [connId]
        );
        const itemId: string = stored.rows[0]?.externalItemId ?? '';
        const account: MalvoAccount = {
            id: 'conta-hist-1',
            type: 'BANK',
            subtype: 'CHECKING_ACCOUNT',
            name: 'Conta Corrente',
            marketingName: null,
            number: '1234',
            currencyCode: 'BRL'
        };
        const transaction: MalvoTransaction = {
            id: 'tx-hist-1',
            accountId: 'conta-hist-1',
            date: DateUtil.todayInBrazil(),
            description: 'MERCADO UNICO',
            descriptionRaw: null,
            amount: -100,
            currencyCode: 'BRL',
            amountInAccountCurrency: null,
            status: 'POSTED',
            categoryId: null,
            paymentData: null,
            merchant: null,
            installmentNumber: null,
            installmentTotal: null
        };
        mockDriver.registerItem({
            id: itemId,
            clientUserId: connId,
            status: 'UPDATED',
            executionStatus: 'SUCCESS',
            customAccounts: [account],
            customTransactions: { 'conta-hist-1': [transaction] },
            reauthorizeStatus: 'LOGIN_IN_PROGRESS',
            reauthorizeUrl: 'https://bank.example/reauth-hist'
        });

        await harness.call(owner.token, 'POST', `${CONNECTIONS}/${connId}/check`);
        await runAsWorker(async () => syncApplication.handle({ connectionId: connId, companyId: owner.company.id, trigger: 'initial' }));

        const reauthSpy = vi.spyOn(client, 'reauthorizeItem');
        try {
            const noopRenew = await harness.call<AuthorizationBody>(owner.token, 'POST', `${CONNECTIONS}/${connId}/reauthorize`);
            expect(noopRenew.status).toBe(200);
            expect(noopRenew.body.authorizationUrl).toBeNull();
            expect(noopRenew.body.connection.status).toBe('active');
            expect(reauthSpy).not.toHaveBeenCalled();
        } finally {
            reauthSpy.mockRestore();
        }

        await harness.pg.query(`UPDATE "BankConnections" SET "consentExpiresAt" = now() - interval '1 hour' WHERE "id" = $1`, [connId]);
        const renewed = await harness.call<AuthorizationBody>(owner.token, 'POST', `${CONNECTIONS}/${connId}/reauthorize`);
        expect(renewed.status).toBe(200);
        expect(renewed.body.connection.status).toBe('awaiting_authorization');
        expect(renewed.body.authorizationUrl).toBe('https://bank.example/reauth-hist');

        const blockedRestart = await harness.call<ProblemBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        expect(blockedRestart).toMatchObject({ status: 409, body: { type: 'connections.creation_in_progress' } });
        expect(mockDriver.deletedItemIds()).not.toContain(itemId.toLowerCase());

        const txTotals = await harness.pg.query<{ count: number; total: number }>(
            `SELECT count(*)::int AS count, sum("amountMinor")::int AS total FROM "Transactions"
             WHERE "companyId" = $1 AND "deletedAt" IS NULL`,
            [owner.company.id]
        );
        expect(txTotals.rows[0]).toEqual({ count: 1, total: -10000 });

        await harness.pg.query(
            `UPDATE "BankConnections" SET "status" = 'needs_attention', "statusReason" = 'login_error' WHERE "id" = $1`,
            [connId]
        );
        mockDriver.registerItem({
            id: itemId,
            clientUserId: connId,
            status: 'LOGIN_ERROR',
            executionStatus: 'LOGIN_ERROR',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS',
            reauthorizeUrl: 'https://bank.example/reauth-race'
        });
        const originalListAccounts = client.listAccounts.bind(client);
        const accountsSpy = vi.spyOn(client, 'listAccounts').mockImplementationOnce(async (session, targetItemId) => {
            const accounts = await originalListAccounts(session, targetItemId);
            await harness.call(owner.token, 'POST', `${CONNECTIONS}/${connId}/reauthorize`);
            return accounts;
        });
        try {
            await runAsWorker(async () => syncApplication.handle({ connectionId: connId, companyId: owner.company.id, trigger: 'manual' }));
        } finally {
            accountsSpy.mockRestore();
        }
        const afterOldSync = await harness.pg.query<{ status: string; statusReason: string | null }>(
            'SELECT "status", "statusReason" FROM "BankConnections" WHERE "id" = $1',
            [connId]
        );
        expect(afterOldSync.rows[0]).toEqual({ status: 'awaiting_authorization', statusReason: null });

        mockDriver.registerItem({ id: itemId, clientUserId: connId, status: 'UPDATED', executionStatus: 'SUCCESS' });
        const afterReturn = await harness.call<CheckBody>(owner.token, 'POST', `${CONNECTIONS}/${connId}/check`);
        expect(afterReturn.body.connection.status).toBe('active');
    });

    it('vencimento após 60 min no Postgres destrava check, início e rotina diária; falha ao excluir Item devolve 503 sem alterar banco', async () => {
        const owner: Account = await harness.signUp('vencimento-pg');
        mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const first = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        const firstId: string = first.body.connection.id;

        await harness.pg.query(`UPDATE "BankConnections" SET "authorizationRequestedAt" = now() - interval '61 minutes' WHERE "id" = $1`, [
            firstId
        ]);
        const expiredCheck = await harness.call<CheckBody>(owner.token, 'POST', `${CONNECTIONS}/${firstId}/check`);
        expect(expiredCheck.status).toBe(200);
        expect(expiredCheck.body.connection).toMatchObject({ status: 'expired', statusReason: 'authorization_expired' });

        const stuckId: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "BankConnections"
               ("id", "companyId", "provider", "externalItemId", "connectorId", "connectorName", "status", "authorizationRequestedAt")
             VALUES ($1, $2, 'malvo', NULL, $3, 'Itaú', 'awaiting_authorization', now() - interval '61 minutes')`,
            [stuckId, owner.company.id, MOCK_CONNECTOR_ITAU]
        );
        const freshItau = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_ITAU,
            cpf: VALID_CPF
        });
        expect(freshItau.status).toBe(201);
        const freshId: string = freshItau.body.connection.id;
        const oldStuck = await harness.pg.query<{ status: string; deletedAt: Date | null }>(
            'SELECT "status", "deletedAt" FROM "BankConnections" WHERE "id" = $1',
            [stuckId]
        );
        expect(oldStuck.rows[0]?.status).toBe('disconnected');
        expect(oldStuck.rows[0]?.deletedAt).not.toBeNull();

        const beforeFailDelete = await harness.pg.query<{ authorizationRequestedAt: Date }>(
            'SELECT "authorizationRequestedAt" FROM "BankConnections" WHERE "id" = $1',
            [freshId]
        );
        const failDeleteSpy = vi.spyOn(client, 'deleteItem').mockRejectedValueOnce(new MalvoUnavailableError('server_error', 503, null));
        try {
            const failedRestart = await harness.call<ProblemBody>(owner.token, 'POST', CONNECTIONS, {
                connectorId: MOCK_CONNECTOR_ITAU,
                cpf: VALID_CPF
            });
            expect(failedRestart).toMatchObject({ status: 503, body: { type: 'connections.provider_unavailable' } });
        } finally {
            failDeleteSpy.mockRestore();
        }
        const intactFresh = await harness.pg.query<{ status: string; deletedAt: Date | null; authorizationRequestedAt: Date }>(
            'SELECT "status", "deletedAt", "authorizationRequestedAt" FROM "BankConnections" WHERE "id" = $1',
            [freshId]
        );
        expect(intactFresh.rows[0]).toEqual({
            status: 'awaiting_authorization',
            deletedAt: null,
            authorizationRequestedAt: beforeFailDelete.rows[0]?.authorizationRequestedAt
        });

        await harness.pg.query(`UPDATE "BankConnections" SET "authorizationRequestedAt" = now() - interval '61 minutes' WHERE "id" = $1`, [
            freshId
        ]);
        publisher.published.length = 0;
        await runAsWorker(async () => fanout.handleTick());
        const afterRecentTick = await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [
            freshId
        ]);
        expect(afterRecentTick.rows[0]?.status).toBe('awaiting_authorization');
        expect(
            publisher.published.filter((message) => message.type === MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested)
        ).toHaveLength(0);

        await harness.pg.query(
            `UPDATE "BankConnections" SET "connectorId" = $2, "status" = 'awaiting_authorization', "statusReason" = NULL, "deletedAt" = NULL, "authorizationRequestedAt" = now() - interval '25 hours' WHERE "id" = $1`,
            [stuckId, MOCK_CONNECTOR_NUBANK]
        );
        await harness.pg.query(`UPDATE "BankConnections" SET "authorizationRequestedAt" = now() - interval '25 hours' WHERE "id" = $1`, [
            freshId
        ]);
        await runAsWorker(async () => fanout.handleTick());
        const afterTickWithItem = await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [
            freshId
        ]);
        expect(afterTickWithItem.rows[0]?.status).toBe('awaiting_authorization');
        const safetyChecks = publisher.published.filter(
            (message) => message.type === MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested
        );
        expect(safetyChecks).toHaveLength(1);
        expect(safetyChecks[0]).toMatchObject({
            payload: { connectionId: freshId, companyId: owner.company.id, stepMinutes: 60, final: true },
            options: { delayMs: 0 }
        });
        const afterTickWithoutItem = await harness.pg.query<{ status: string; statusReason: string | null }>(
            'SELECT "status", "statusReason" FROM "BankConnections" WHERE "id" = $1',
            [stuckId]
        );
        expect(afterTickWithoutItem.rows[0]).toEqual({ status: 'expired', statusReason: 'authorization_expired' });
    });

    it('trava no Redis + Postgres: /check durante exclusão não ativa Item apagado, início durante /check devolve 409 e duas renovações fazem 1 PATCH', async () => {
        const deleteRaceOwner: Account = await harness.signUp('corrida-check-delete');
        mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const startedA = await harness.call<AuthorizationBody>(deleteRaceOwner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        const connA: string = startedA.body.connection.id;
        const itemA: string =
            (await harness.pg.query<{ externalItemId: string }>('SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1', [connA]))
                .rows[0]?.externalItemId ?? '';
        mockDriver.registerItem({ id: itemA, clientUserId: connA, status: 'UPDATED', executionStatus: 'SUCCESS' });

        const originalDelete = client.deleteItem.bind(client);
        let markInDelete: () => void = () => undefined;
        const enteredDelete: Promise<void> = new Promise<void>((resolve) => {
            markInDelete = resolve;
        });
        let releaseDelete: () => void = () => undefined;
        const deleteGate: Promise<void> = new Promise<void>((resolve) => {
            releaseDelete = resolve;
        });
        const deleteSpy = vi.spyOn(client, 'deleteItem').mockImplementationOnce(async (session, targetItemId) => {
            markInDelete();
            await deleteGate;
            return originalDelete(session, targetItemId);
        });
        try {
            const restartRequest = harness.call<AuthorizationBody>(deleteRaceOwner.token, 'POST', CONNECTIONS, {
                connectorId: MOCK_CONNECTOR_NUBANK,
                cpf: VALID_CPF
            });
            await enteredDelete;
            const busyCheck = await harness.call<CheckBody>(deleteRaceOwner.token, 'POST', `${CONNECTIONS}/${connA}/check`);
            expect(busyCheck.status).toBe(200);
            expect(busyCheck.body.connection.status).toBe('awaiting_authorization');
            releaseDelete();
            const restarted = await restartRequest;
            expect(restarted.status).toBe(201);
            expect(restarted.body.connection.id).not.toBe(connA);
        } finally {
            releaseDelete();
            deleteSpy.mockRestore();
        }
        const replacedRow = await harness.pg.query<{ status: string; deletedAt: Date | null }>(
            'SELECT "status", "deletedAt" FROM "BankConnections" WHERE "id" = $1',
            [connA]
        );
        expect(replacedRow.rows[0]?.status).toBe('disconnected');
        expect(replacedRow.rows[0]?.deletedAt).not.toBeNull();

        const checkRaceOwner: Account = await harness.signUp('corrida-check-recomeco');
        const startedB = await harness.call<AuthorizationBody>(checkRaceOwner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        const connB: string = startedB.body.connection.id;
        const itemB: string =
            (await harness.pg.query<{ externalItemId: string }>('SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1', [connB]))
                .rows[0]?.externalItemId ?? '';
        mockDriver.registerItem({ id: itemB, clientUserId: connB, status: 'UPDATED', executionStatus: 'SUCCESS' });

        const originalGet = client.getItem.bind(client);
        let markInGet: () => void = () => undefined;
        const enteredGet: Promise<void> = new Promise<void>((resolve) => {
            markInGet = resolve;
        });
        let releaseGet: () => void = () => undefined;
        const getGate: Promise<void> = new Promise<void>((resolve) => {
            releaseGet = resolve;
        });
        const getSpy = vi.spyOn(client, 'getItem').mockImplementationOnce(async (session, targetItemId) => {
            markInGet();
            await getGate;
            return originalGet(session, targetItemId);
        });
        const deleteSpyB = vi.spyOn(client, 'deleteItem');
        try {
            const checkRequest = harness.call<CheckBody>(checkRaceOwner.token, 'POST', `${CONNECTIONS}/${connB}/check`);
            await enteredGet;
            const restartDuringCheck = await harness.call<ProblemBody>(checkRaceOwner.token, 'POST', CONNECTIONS, {
                connectorId: MOCK_CONNECTOR_NUBANK,
                cpf: VALID_CPF
            });
            expect(restartDuringCheck).toMatchObject({ status: 409, body: { type: 'connections.creation_in_progress' } });
            releaseGet();
            const checkResult = await checkRequest;
            expect(checkResult.status).toBe(200);
            expect(checkResult.body.connection.status).toBe('active');
            expect(deleteSpyB).not.toHaveBeenCalled();
            expect(mockDriver.deletedItemIds()).not.toContain(itemB.toLowerCase());
        } finally {
            releaseGet();
            getSpy.mockRestore();
            deleteSpyB.mockRestore();
        }
        const activeRow = await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [connB]);
        expect(activeRow.rows[0]?.status).toBe('active');

        const renewOwner: Account = await harness.signUp('corrida-renovacao');
        const toRenew = await harness.call<AuthorizationBody>(renewOwner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_ITAU,
            cpf: VALID_CPF
        });
        const renewId: string = toRenew.body.connection.id;
        const renewItemId: string =
            (
                await harness.pg.query<{ externalItemId: string }>('SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1', [
                    renewId
                ])
            ).rows[0]?.externalItemId ?? '';
        await harness.pg.query(
            `UPDATE "BankConnections" SET "status" = 'expired', "statusReason" = 'authorization_expired' WHERE "id" = $1`,
            [renewId]
        );
        mockDriver.registerItem({
            id: renewItemId,
            clientUserId: renewId,
            status: 'OUTDATED',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS',
            reauthorizeUrl: 'https://bank.example/reauth-concurrent'
        });
        const originalReauth = client.reauthorizeItem.bind(client);
        let markInReauth: () => void = () => undefined;
        const enteredReauth: Promise<void> = new Promise<void>((resolve) => {
            markInReauth = resolve;
        });
        let releaseReauth: () => void = () => undefined;
        const reauthGate: Promise<void> = new Promise<void>((resolve) => {
            releaseReauth = resolve;
        });
        const reauthSpy = vi.spyOn(client, 'reauthorizeItem').mockImplementation(async (session, targetItemId, redirect) => {
            markInReauth();
            await reauthGate;
            return originalReauth(session, targetItemId, redirect);
        });
        const createDuringReauthSpy = vi.spyOn(client, 'createItem');
        try {
            const firstRenew = harness.call<Partial<AuthorizationBody & ProblemBody>>(
                renewOwner.token,
                'POST',
                `${CONNECTIONS}/${renewId}/reauthorize`
            );
            await enteredReauth;
            const secondRenew = await harness.call<Partial<AuthorizationBody & ProblemBody>>(
                renewOwner.token,
                'POST',
                `${CONNECTIONS}/${renewId}/reauthorize`
            );
            expect(secondRenew.status).toBe(409);
            expect(secondRenew.body.type).toBe('connections.creation_in_progress');
            expect(secondRenew.body.authorizationUrl).toBeUndefined();
            const startDuringRenew = await harness.call<ProblemBody>(renewOwner.token, 'POST', CONNECTIONS, {
                connectorId: MOCK_CONNECTOR_ITAU,
                cpf: VALID_CPF
            });
            expect(startDuringRenew).toMatchObject({ status: 409, body: { type: 'connections.creation_in_progress' } });
            expect(createDuringReauthSpy).not.toHaveBeenCalled();
            releaseReauth();
            const winner = await firstRenew;
            expect(winner.status).toBe(200);
            expect(winner.body.authorizationUrl).toBe('https://bank.example/reauth-concurrent');
            expect(reauthSpy).toHaveBeenCalledTimes(1);
        } finally {
            releaseReauth();
            reauthSpy.mockRestore();
            createDuringReauthSpy.mockRestore();
        }
        const renewedRow = await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [renewId]);
        expect(renewedRow.rows[0]?.status).toBe('awaiting_authorization');
    });

    it('renovação vencida com histórico devolve 409 sem excluir Item nem duplicar gastos (expired e outdated) e libera outra conta depois', async () => {
        const scenarios: readonly {
            readonly label: string;
            readonly resetToOutdated: boolean;
            readonly expectedStatus: string;
            readonly expectedReason: string;
        }[] = [
            {
                label: 'vencida-historico-expired',
                resetToOutdated: false,
                expectedStatus: 'expired',
                expectedReason: 'authorization_expired'
            },
            {
                label: 'vencida-historico-outdated',
                resetToOutdated: true,
                expectedStatus: 'needs_attention',
                expectedReason: 'outdated'
            }
        ];

        for (const scenario of scenarios) {
            const ownerE: Account = await harness.signUp(scenario.label);
            mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
                status: 'LOGIN_IN_PROGRESS',
                executionStatus: 'USER_AUTHORIZATION_PENDING'
            });
            const startedE = await harness.call<AuthorizationBody>(ownerE.token, 'POST', CONNECTIONS, {
                connectorId: MOCK_CONNECTOR_NUBANK,
                cpf: VALID_CPF
            });
            const connE: string = startedE.body.connection.id;
            const itemE: string =
                (
                    await harness.pg.query<{ externalItemId: string }>('SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1', [
                        connE
                    ])
                ).rows[0]?.externalItemId ?? '';
            const accountE: MalvoAccount = {
                id: `conta-${scenario.label}`,
                type: 'BANK',
                subtype: 'CHECKING_ACCOUNT',
                name: 'Conta Corrente',
                marketingName: null,
                number: '1234',
                currencyCode: 'BRL'
            };
            const txE: MalvoTransaction = {
                id: `tx-${scenario.label}`,
                accountId: accountE.id,
                date: DateUtil.todayInBrazil(),
                description: 'MERCADO E',
                descriptionRaw: null,
                amount: -100,
                currencyCode: 'BRL',
                amountInAccountCurrency: null,
                status: 'POSTED',
                categoryId: null,
                paymentData: null,
                merchant: null,
                installmentNumber: null,
                installmentTotal: null
            };
            mockDriver.registerItem({
                id: itemE,
                clientUserId: connE,
                status: 'UPDATED',
                executionStatus: 'SUCCESS',
                customAccounts: [accountE],
                customTransactions: { [accountE.id]: [txE] }
            });
            await harness.call(ownerE.token, 'POST', `${CONNECTIONS}/${connE}/check`);
            await runAsWorker(async () =>
                syncApplication.handle({ connectionId: connE, companyId: ownerE.company.id, trigger: 'initial' })
            );

            mockDriver.registerItem({
                id: itemE,
                clientUserId: connE,
                status: 'OUTDATED',
                customAccounts: [accountE],
                reauthorizeStatus: 'LOGIN_IN_PROGRESS',
                reauthorizeUrl: 'https://bank.example/reauth-e'
            });
            await harness.pg.query(`UPDATE "BankConnections" SET "status" = 'needs_attention' WHERE "id" = $1`, [connE]);
            expect((await harness.call<AuthorizationBody>(ownerE.token, 'POST', `${CONNECTIONS}/${connE}/reauthorize`)).status).toBe(200);
            if (scenario.resetToOutdated) {
                mockDriver.registerItem({
                    id: itemE,
                    clientUserId: connE,
                    status: 'OUTDATED',
                    executionStatus: 'LOGIN_ERROR',
                    customAccounts: [accountE]
                });
            }
            await harness.pg.query(
                `UPDATE "BankConnections" SET "authorizationRequestedAt" = now() - interval '61 minutes' WHERE "id" = $1`,
                [connE]
            );

            const blocked = await harness.call<ProblemBody>(ownerE.token, 'POST', CONNECTIONS, {
                connectorId: MOCK_CONNECTOR_NUBANK,
                cpf: VALID_CPF
            });
            expect(blocked).toMatchObject({ status: 409, body: { type: 'connections.creation_in_progress' } });
            expect(mockDriver.deletedItemIds()).not.toContain(itemE.toLowerCase());
            const settledE = await harness.pg.query<{ status: string; statusReason: string | null }>(
                'SELECT "status", "statusReason" FROM "BankConnections" WHERE "id" = $1',
                [connE]
            );
            expect(settledE.rows[0]).toEqual({ status: scenario.expectedStatus, statusReason: scenario.expectedReason });
            const txTotals = await harness.pg.query<{ count: number; total: number }>(
                `SELECT count(*)::int AS count, sum("amountMinor")::int AS total FROM "Transactions"
                 WHERE "companyId" = $1 AND "deletedAt" IS NULL`,
                [ownerE.company.id]
            );
            expect(txTotals.rows[0]).toEqual({ count: 1, total: -10000 });

            const another = await harness.call<AuthorizationBody>(ownerE.token, 'POST', CONNECTIONS, {
                connectorId: MOCK_CONNECTOR_NUBANK,
                cpf: VALID_CPF
            });
            expect(another.status).toBe(201);
            expect(another.body.connection.id).not.toBe(connE);
        }
    });

    it('importação que muda estado para active no meio do PATCH da renovação mantém URL e awaiting_authorization', async () => {
        const ownerF: Account = await harness.signUp('patch-importacao-pg');
        const startedF = await harness.call<AuthorizationBody>(ownerF.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_ITAU,
            cpf: VALID_CPF
        });
        const connF: string = startedF.body.connection.id;
        const itemF: string =
            (await harness.pg.query<{ externalItemId: string }>('SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1', [connF]))
                .rows[0]?.externalItemId ?? '';
        await harness.pg.query(
            `UPDATE "BankConnections" SET "status" = 'needs_attention', "statusReason" = 'login_error' WHERE "id" = $1`,
            [connF]
        );
        mockDriver.registerItem({
            id: itemF,
            clientUserId: connF,
            status: 'LOGIN_ERROR',
            executionStatus: 'LOGIN_ERROR',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS',
            reauthorizeUrl: 'https://bank.example/reauth-f'
        });
        const originalReauthF = client.reauthorizeItem.bind(client);
        let busySyncDirective: unknown = null;
        const reauthFSpy = vi.spyOn(client, 'reauthorizeItem').mockImplementationOnce(async (session, targetItemId, redirect) => {
            const renewed = await originalReauthF(session, targetItemId, redirect);
            busySyncDirective = await runAsWorker(async () =>
                syncApplication.handle({ connectionId: connF, companyId: ownerF.company.id, trigger: 'manual' })
            );
            await harness.pg.query(`UPDATE "BankConnections" SET "status" = 'active', "statusReason" = NULL WHERE "id" = $1`, [connF]);
            const duringPatch = await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [
                connF
            ]);
            expect(duringPatch.rows[0]?.status).toBe('active');
            return renewed;
        });
        try {
            const renewedF = await harness.call<AuthorizationBody>(ownerF.token, 'POST', `${CONNECTIONS}/${connF}/reauthorize`);
            expect(busySyncDirective).toEqual({ retryAfterSeconds: 10, failure: null });
            expect(renewedF.status).toBe(200);
            expect(renewedF.body.authorizationUrl).toBe('https://bank.example/reauth-f');
            expect(renewedF.body.connection.status).toBe('awaiting_authorization');
        } finally {
            reauthFSpy.mockRestore();
        }
        const syncRunsF = await harness.pg.query<{ total: number }>(
            'SELECT count(*)::int AS total FROM "BankSyncRuns" WHERE "connectionId" = $1',
            [connF]
        );
        expect(syncRunsF.rows[0]?.total).toBe(0);
        const afterF = await harness.pg.query<{ status: string; statusReason: string | null }>(
            'SELECT "status", "statusReason" FROM "BankConnections" WHERE "id" = $1',
            [connF]
        );
        expect(afterF.rows[0]).toEqual({ status: 'awaiting_authorization', statusReason: null });
    });

    it('nova conexão tira da lista vencidas sem histórico, mantém pendência de exclusão e preserva com histórico, outro banco e outra empresa', async () => {
        const owner: Account = await harness.signUp('vencidas-limpeza-a');
        const otherOwner: Account = await harness.signUp('vencidas-limpeza-b');
        const pendingDomain: PendingItemDeletionDomain = harness.app.get(PendingItemDeletionDomain, { strict: false });
        const accounts: FinancialAccountService = harness.app.get(FinancialAccountService, { strict: false });

        const expiredAt: Date = new Date('2026-12-30T10:00:00.000Z');
        const expiredNoHistoryWithItemId: string = crypto.randomUUID();
        const expiredItemId: string = crypto.randomUUID();
        const expiredNoHistoryNoItemId: string = crypto.randomUUID();
        const expiredWithSuccessId: string = crypto.randomUUID();
        const expiredWithAccountId: string = crypto.randomUUID();
        const expiredOtherBankId: string = crypto.randomUUID();
        const otherCompanyExpiredId: string = crypto.randomUUID();

        await harness.pg.query(
            `INSERT INTO "BankConnections"
               ("id", "companyId", "provider", "externalItemId", "connectorId", "connectorName", "status", "statusReason", "authorizationRequestedAt", "lastSuccessAt")
             VALUES ($1, $2, 'malvo', $3, $4, 'Nubank', 'expired', 'authorization_expired', $5, NULL),
                    ($6, $2, 'malvo', NULL, $4, 'Nubank', 'expired', 'authorization_expired', $5, NULL),
                    ($7, $2, 'malvo', $8, $4, 'Nubank', 'expired', 'authorization_expired', $5, now()),
                    ($9, $2, 'malvo', $10, $4, 'Nubank', 'expired', 'authorization_expired', $5, NULL),
                    ($11, $2, 'malvo', NULL, $12, 'Itaú', 'expired', 'authorization_expired', $5, NULL),
                    ($13, $14, 'malvo', NULL, $4, 'Nubank', 'expired', 'authorization_expired', $5, NULL)`,
            [
                expiredNoHistoryWithItemId,
                owner.company.id,
                expiredItemId,
                MOCK_CONNECTOR_NUBANK,
                expiredAt,
                expiredNoHistoryNoItemId,
                expiredWithSuccessId,
                crypto.randomUUID(),
                expiredWithAccountId,
                crypto.randomUUID(),
                expiredOtherBankId,
                MOCK_CONNECTOR_ITAU,
                otherCompanyExpiredId,
                otherOwner.company.id
            ]
        );
        const linked = await harness.inCompany(owner.company.id, async () =>
            accounts.upsertProviderAccount({
                provider: 'malvo',
                externalId: `malvo:expired-hist-${expiredWithAccountId}`,
                kind: 'checking',
                name: 'Conta Histórico',
                currency: 'BRL'
            })
        );
        await harness.pg.query(
            'INSERT INTO "BankConnectionAccounts" ("id", "companyId", "connectionId", "accountId", "externalAccountId") VALUES (gen_random_uuid(), $1, $2, $3, $4)',
            [owner.company.id, expiredWithAccountId, linked.id, `ext-${expiredWithAccountId}`]
        );
        mockDriver.registerItem({
            id: expiredItemId,
            clientUserId: expiredNoHistoryWithItemId,
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const pending = await pendingDomain.record({
            connectionId: expiredNoHistoryWithItemId,
            externalItemId: expiredItemId,
            reason: 'expired',
            expectedAuthorizationRequestedAt: expiredAt
        });

        const started = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        expect(started.status).toBe(201);

        const ownerOverview = await harness.call<OverviewBody>(owner.token, 'GET', CONNECTIONS);
        const ownerIds: string[] = ownerOverview.body.connections.map((entry) => entry.id);
        expect(ownerIds).not.toContain(expiredNoHistoryWithItemId);
        expect(ownerIds).not.toContain(expiredNoHistoryNoItemId);
        expect(ownerIds).toEqual(
            expect.arrayContaining([expiredWithSuccessId, expiredWithAccountId, expiredOtherBankId, started.body.connection.id])
        );
        expect(ownerIds).toHaveLength(4);

        const removedRows = await harness.pg.query<{
            id: string;
            status: string;
            statusReason: string | null;
            deletedAt: Date | null;
            externalItemId: string | null;
        }>('SELECT "id", "status", "statusReason", "deletedAt", "externalItemId" FROM "BankConnections" WHERE "id" = ANY($1)', [
            [expiredNoHistoryWithItemId, expiredNoHistoryNoItemId]
        ]);
        expect(removedRows.rows).toHaveLength(2);
        for (const row of removedRows.rows) {
            expect(row.status).toBe('disconnected');
            expect(row.statusReason).toBeNull();
            expect(row.deletedAt).not.toBeNull();
        }
        expect(removedRows.rows.find((row) => row.id === expiredNoHistoryWithItemId)?.externalItemId).toBe(expiredItemId);

        const otherOverview = await harness.call<OverviewBody>(otherOwner.token, 'GET', CONNECTIONS);
        expect(otherOverview.body.connections.map((entry) => ({ id: entry.id, status: entry.status }))).toEqual([
            { id: otherCompanyExpiredId, status: 'expired' }
        ]);

        const pendingLeft = await harness.pg.query<{ id: string; reason: string }>(
            'SELECT "id", "reason" FROM "BankPendingItemDeletions" WHERE "id" = $1',
            [pending.id]
        );
        expect(pendingLeft.rows).toEqual([{ id: pending.id, reason: 'expired' }]);

        expect(await runAsWorker(async () => application.handlePendingDeletion({ pendingId: pending.id }, false))).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
        expect(mockDriver.deletedItemIds()).toContain(expiredItemId.toLowerCase());
        const pendingAfter = await harness.pg.query<{ total: number }>(
            'SELECT count(*)::int AS total FROM "BankPendingItemDeletions" WHERE "id" = $1',
            [pending.id]
        );
        expect(pendingAfter.rows[0]?.total).toBe(0);
        const newRow = await harness.pg.query<{ status: string; deletedAt: Date | null }>(
            'SELECT "status", "deletedAt" FROM "BankConnections" WHERE "id" = $1',
            [started.body.connection.id]
        );
        expect(newRow.rows[0]).toEqual({ status: 'awaiting_authorization', deletedAt: null });
    });

    it('reauthorize de aguardando vencida sem histórico devolve 422 sem revogar e novo início limpa a lista; com histórico revoga se Item sumir', async () => {
        const owner: Account = await harness.signUp('reauth-vencida-r3');
        mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const started = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        const connId: string = started.body.connection.id;
        const itemId: string =
            (await harness.pg.query<{ externalItemId: string }>('SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1', [connId]))
                .rows[0]?.externalItemId ?? '';
        await harness.pg.query(`UPDATE "BankConnections" SET "authorizationRequestedAt" = now() - interval '61 minutes' WHERE "id" = $1`, [
            connId
        ]);

        const getItemSpy = vi.spyOn(client, 'getItem');
        const reauthSpy = vi.spyOn(client, 'reauthorizeItem');
        try {
            const response = await harness.call<ProblemBody>(owner.token, 'POST', `${CONNECTIONS}/${connId}/reauthorize`);
            expect(response).toMatchObject({ status: 422, body: { type: 'connections.item_not_found' } });
            expect(reauthSpy).not.toHaveBeenCalled();
            expect(getItemSpy).toHaveBeenCalledTimes(2);
        } finally {
            getItemSpy.mockRestore();
            reauthSpy.mockRestore();
        }

        expect(mockDriver.deletedItemIds()).toContain(itemId.toLowerCase());
        const afterReauth = await harness.pg.query<{ status: string; statusReason: string | null; deletedAt: Date | null }>(
            'SELECT "status", "statusReason", "deletedAt" FROM "BankConnections" WHERE "id" = $1',
            [connId]
        );
        expect(afterReauth.rows[0]).toEqual({ status: 'expired', statusReason: 'authorization_expired', deletedAt: null });

        const fresh = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        expect(fresh.status).toBe(201);
        const overview = await harness.call<OverviewBody>(owner.token, 'GET', CONNECTIONS);
        expect(overview.body.connections.map((entry) => entry.id)).toEqual([fresh.body.connection.id]);

        const expiredWithHistoryId: string = crypto.randomUUID();
        const missingHistoryItemId: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "BankConnections"
               ("id", "companyId", "provider", "externalItemId", "connectorId", "connectorName", "status", "statusReason", "authorizationRequestedAt", "lastSuccessAt")
             VALUES ($1, $2, 'malvo', $3, $4, 'Itaú', 'expired', 'authorization_expired', now() - interval '2 hours', now() - interval '1 day')`,
            [expiredWithHistoryId, owner.company.id, missingHistoryItemId, MOCK_CONNECTOR_ITAU]
        );
        const historyMissing = await harness.call<ProblemBody>(owner.token, 'POST', `${CONNECTIONS}/${expiredWithHistoryId}/reauthorize`);
        expect(historyMissing).toMatchObject({ status: 422, body: { type: 'connections.item_not_found' } });
        const historyAfter = await harness.pg.query<{ status: string; statusReason: string | null }>(
            'SELECT "status", "statusReason" FROM "BankConnections" WHERE "id" = $1',
            [expiredWithHistoryId]
        );
        expect(historyAfter.rows[0]).toEqual({ status: 'revoked', statusReason: 'item_not_found' });
    });
});

describe('bank connections authorization — fila real (BullMQ)', () => {
    let realHarness: AllocationHarness;
    let mockDriver: MockMalvoClientDriver;
    let client: MalvoClientPort;
    let redis: RedisConnection;
    let checkPublisher: AuthorizationCheckPublisherService;
    let queue: Queue;

    beforeAll(async () => {
        realHarness = await AllocationHarness.start('bank_auth_queue');
        mockDriver = realHarness.app.get(MockMalvoClientDriver, { strict: false });
        client = realHarness.app.get(MalvoClientPort, { strict: false });
        redis = realHarness.app.get(RedisConnection, { strict: false });
        checkPublisher = realHarness.app.get(AuthorizationCheckPublisherService, { strict: false });
        queue = new Queue(QUEUES.bankConnections, { connection: redis.connection, prefix: bullPrefixFromEnvironment() });
    });

    beforeEach(() => {
        mockDriver.reset();
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        await queue.close();
        await realHarness.stop();
    });

    it('primeira importação em estado failed volta a rodar após novo /check usando retryFailed', async () => {
        const owner: Account = await realHarness.signUp('fila-real-retry-failed');
        mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const started = await realHarness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        const connId: string = started.body.connection.id;
        const stored = await realHarness.pg.query<{ externalItemId: string; authorizationRequestedAt: Date }>(
            'SELECT "externalItemId", "authorizationRequestedAt" FROM "BankConnections" WHERE "id" = $1',
            [connId]
        );
        const itemId: string = stored.rows[0]?.externalItemId ?? '';
        const requestedAt: Date = stored.rows[0]?.authorizationRequestedAt ?? new Date();
        const syncId: string = `bank-sync-${connId}-initial-${String(requestedAt.getTime())}`;
        mockDriver.registerItem({
            id: itemId,
            clientUserId: connId,
            status: 'UPDATED',
            executionStatus: 'SUCCESS',
            accountKeys: ['nubank-checking']
        });

        const failAccounts = vi.spyOn(client, 'listAccounts').mockRejectedValue(new MalvoUnavailableError('rate_limited', 429, 0.05));
        try {
            const firstCheck = await realHarness.call<CheckBody>(owner.token, 'POST', `${CONNECTIONS}/${connId}/check`);
            expect(firstCheck.status).toBe(200);
            expect(firstCheck.body.connection.status).toBe('active');

            await vi.waitFor(
                async () => {
                    const failedJob = await queue.getJob(syncId);
                    expect(await failedJob?.getState()).toBe('failed');
                },
                { timeout: 15_000, interval: 100 }
            );
        } finally {
            failAccounts.mockRestore();
        }

        const retryCheck = await realHarness.call<CheckBody>(owner.token, 'POST', `${CONNECTIONS}/${connId}/check`);
        expect(retryCheck.status).toBe(200);
        await vi.waitFor(
            async () => {
                const row = await realHarness.pg.query<{ lastSuccessAt: Date | null }>(
                    'SELECT "lastSuccessAt" FROM "BankConnections" WHERE "id" = $1',
                    [connId]
                );
                expect(row.rows[0]?.lastSuccessAt).not.toBeNull();
            },
            { timeout: 15_000, interval: 100 }
        );
        const txCount = await realHarness.pg.query<{ total: number }>(
            `SELECT count(*)::int AS total FROM "Transactions" WHERE "companyId" = $1 AND "deletedAt" IS NULL`,
            [owner.company.id]
        );
        expect(txCount.rows[0]?.total).toBeGreaterThan(0);
    });

    it('voltas por trava ocupada não gastam tentativas (ocupada, ocupada, 429, UPDATED -> active) e três 429 seguidos esgotam', async () => {
        const busyOwner: Account = await realHarness.signUp('fila-real-trava-ocupada');
        mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const started = await realHarness.call<AuthorizationBody>(busyOwner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        const connId: string = started.body.connection.id;
        const stored = await realHarness.pg.query<{ externalItemId: string; authorizationRequestedAt: Date }>(
            'SELECT "externalItemId", "authorizationRequestedAt" FROM "BankConnections" WHERE "id" = $1',
            [connId]
        );
        const itemId: string = stored.rows[0]?.externalItemId ?? '';
        const requestedAt: Date = stored.rows[0]?.authorizationRequestedAt ?? new Date();
        const checkId: string = authorizationCheckJobId(connId, requestedAt, 60);
        mockDriver.registerItem({ id: itemId, clientUserId: connId, status: 'UPDATED', executionStatus: 'SUCCESS' });

        const lockKey: string = `bank-auth:connection:${connId.toLowerCase()}`;
        await redis.acquireLock(lockKey, 60_000, 'holder');
        const originalGetBusy = client.getItem.bind(client);
        let busyRateLimitedOnce: boolean = false;
        let busyGetCalls: number = 0;
        const getSpy = vi.spyOn(client, 'getItem').mockImplementation(async (session, targetItemId) => {
            if (targetItemId === itemId) {
                busyGetCalls += 1;
                if (!busyRateLimitedOnce) {
                    busyRateLimitedOnce = true;
                    throw new MalvoUnavailableError('rate_limited', 429, 60);
                }
            }
            return originalGetBusy(session, targetItemId);
        });
        try {
            await checkPublisher.publishFinalNow([{ id: connId, companyId: busyOwner.company.id, authorizationRequestedAt: requestedAt }]);

            await vi.waitFor(
                async () => {
                    const current = await queue.getJob(checkId);
                    expect(await current?.getState()).toBe('delayed');
                    expect((current?.data as { busyYields?: number } | undefined)?.busyYields).toBe(1);
                },
                { timeout: 10_000, interval: 50 }
            );
            await (await queue.getJob(checkId))?.promote();

            await vi.waitFor(
                async () => {
                    const current = await queue.getJob(checkId);
                    expect(await current?.getState()).toBe('delayed');
                    expect((current?.data as { busyYields?: number } | undefined)?.busyYields).toBe(2);
                },
                { timeout: 10_000, interval: 50 }
            );

            await redis.releaseLock(lockKey, 'holder');
            await (await queue.getJob(checkId))?.promote();

            await vi.waitFor(
                async () => {
                    const current = await queue.getJob(checkId);
                    expect(busyGetCalls).toBe(1);
                    expect(await current?.getState()).toBe('delayed');
                    expect((current?.data as { busyYields?: number } | undefined)?.busyYields).toBe(2);
                },
                { timeout: 10_000, interval: 50 }
            );
            const stillAwaiting = await realHarness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [
                connId
            ]);
            expect(stillAwaiting.rows[0]?.status).toBe('awaiting_authorization');

            await (await queue.getJob(checkId))?.promote();
            await vi.waitFor(
                async () => {
                    const row = await realHarness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [
                        connId
                    ]);
                    expect(row.rows[0]?.status).toBe('active');
                },
                { timeout: 10_000, interval: 50 }
            );
        } finally {
            await redis.releaseLock(lockKey, 'holder');
            getSpy.mockRestore();
        }

        const exhaustOwner: Account = await realHarness.signUp('fila-real-tres-429');
        const startedExhaust = await realHarness.call<AuthorizationBody>(exhaustOwner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_ITAU,
            cpf: VALID_CPF
        });
        const exhaustId: string = startedExhaust.body.connection.id;
        const storedExhaust = await realHarness.pg.query<{ externalItemId: string; authorizationRequestedAt: Date }>(
            'SELECT "externalItemId", "authorizationRequestedAt" FROM "BankConnections" WHERE "id" = $1',
            [exhaustId]
        );
        const exhaustItemId: string = storedExhaust.rows[0]?.externalItemId ?? '';
        const exhaustRequestedAt: Date = storedExhaust.rows[0]?.authorizationRequestedAt ?? new Date();
        const exhaustCheckId: string = authorizationCheckJobId(exhaustId, exhaustRequestedAt, 60);
        const originalGetExhaust = client.getItem.bind(client);
        let exhaustGetCalls: number = 0;
        const rateLimitSpy = vi.spyOn(client, 'getItem').mockImplementation(async (session, targetItemId) => {
            if (targetItemId === exhaustItemId) {
                exhaustGetCalls += 1;
                throw new MalvoUnavailableError('rate_limited', 429, 60);
            }
            return originalGetExhaust(session, targetItemId);
        });
        try {
            await checkPublisher.publishFinalNow([
                { id: exhaustId, companyId: exhaustOwner.company.id, authorizationRequestedAt: exhaustRequestedAt }
            ]);
            for (const expectedCalls of [1, 2]) {
                await vi.waitFor(
                    async () => {
                        const current = await queue.getJob(exhaustCheckId);
                        expect(exhaustGetCalls).toBe(expectedCalls);
                        expect(await current?.getState()).toBe('delayed');
                    },
                    { timeout: 10_000, interval: 50 }
                );
                await (await queue.getJob(exhaustCheckId))?.promote();
            }
            await vi.waitFor(
                async () => {
                    const current = await queue.getJob(exhaustCheckId);
                    expect(exhaustGetCalls).toBe(3);
                    expect(await current?.getState()).toBe('failed');
                },
                { timeout: 10_000, interval: 50 }
            );
        } finally {
            rateLimitSpy.mockRestore();
        }
        const expiredRow = await realHarness.pg.query<{ status: string; statusReason: string | null }>(
            'SELECT "status", "statusReason" FROM "BankConnections" WHERE "id" = $1',
            [exhaustId]
        );
        expect(expiredRow.rows[0]).toEqual({ status: 'expired', statusReason: 'authorization_expired' });
    });

    it('todas as contas com 503 na primeira vez fazem a fila repetir sozinha e concluir a importação', async () => {
        const owner: Account = await realHarness.signUp('fila-real-contas-503');
        mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const started = await realHarness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        const connId: string = started.body.connection.id;
        const stored = await realHarness.pg.query<{ externalItemId: string; authorizationRequestedAt: Date }>(
            'SELECT "externalItemId", "authorizationRequestedAt" FROM "BankConnections" WHERE "id" = $1',
            [connId]
        );
        const itemId: string = stored.rows[0]?.externalItemId ?? '';
        const requestedAt: Date = stored.rows[0]?.authorizationRequestedAt ?? new Date();
        const syncId: string = `bank-sync-${connId}-initial-${String(requestedAt.getTime())}`;
        const acc1: MalvoAccount = {
            id: 'retry-all-acc-1',
            type: 'BANK',
            subtype: 'CHECKING_ACCOUNT',
            name: 'Conta 1',
            marketingName: null,
            number: '1111',
            currencyCode: 'BRL'
        };
        const acc2: MalvoAccount = {
            id: 'retry-all-acc-2',
            type: 'CREDIT',
            subtype: 'CREDIT_CARD',
            name: 'Cartão 2',
            marketingName: null,
            number: '2222',
            currencyCode: 'BRL'
        };
        const tx1: MalvoTransaction = {
            id: 'retry-all-tx-1',
            accountId: acc1.id,
            date: DateUtil.todayInBrazil(),
            description: 'COMPRA CONTA 1',
            descriptionRaw: null,
            amount: -45,
            currencyCode: 'BRL',
            amountInAccountCurrency: null,
            status: 'POSTED',
            categoryId: null,
            paymentData: null,
            merchant: null,
            installmentNumber: null,
            installmentTotal: null
        };
        const tx2: MalvoTransaction = {
            id: 'retry-all-tx-2',
            accountId: acc2.id,
            date: DateUtil.todayInBrazil(),
            description: 'COMPRA CARTAO 2',
            descriptionRaw: null,
            amount: 80,
            currencyCode: 'BRL',
            amountInAccountCurrency: null,
            status: 'POSTED',
            categoryId: null,
            paymentData: null,
            merchant: null,
            installmentNumber: null,
            installmentTotal: null
        };
        mockDriver.registerItem({
            id: itemId,
            clientUserId: connId,
            status: 'UPDATED',
            executionStatus: 'SUCCESS',
            customAccounts: [acc1, acc2],
            customTransactions: { [acc1.id]: [tx1], [acc2.id]: [tx2] }
        });

        const originalListTx = client.listTransactions.bind(client);
        const failedFirstAttempt: Set<string> = new Set<string>();
        const listTxSpy = vi.spyOn(client, 'listTransactions').mockImplementation(async (session, query) => {
            if ((query.accountId === acc1.id || query.accountId === acc2.id) && !failedFirstAttempt.has(query.accountId)) {
                failedFirstAttempt.add(query.accountId);
                throw new MalvoUnavailableError('server_error', 503, 0.05);
            }
            return originalListTx(session, query);
        });
        try {
            const checked = await realHarness.call<CheckBody>(owner.token, 'POST', `${CONNECTIONS}/${connId}/check`);
            expect(checked.status).toBe(200);
            expect(checked.body.connection.status).toBe('active');

            await vi.waitFor(
                async () => {
                    const row = await realHarness.pg.query<{ lastSuccessAt: Date | null }>(
                        'SELECT "lastSuccessAt" FROM "BankConnections" WHERE "id" = $1',
                        [connId]
                    );
                    expect(row.rows[0]?.lastSuccessAt).not.toBeNull();
                },
                { timeout: 15_000, interval: 50 }
            );
        } finally {
            listTxSpy.mockRestore();
        }

        expect([...failedFirstAttempt].sort()).toEqual([acc1.id, acc2.id]);
        const runs = await realHarness.pg.query<{ status: string; failureCode: string | null }>(
            'SELECT "status", "failureCode" FROM "BankSyncRuns" WHERE "connectionId" = $1 ORDER BY "startedAt" ASC',
            [connId]
        );
        expect(runs.rows).toEqual([
            { status: 'failed', failureCode: 'account_failed' },
            { status: 'succeeded', failureCode: null }
        ]);
        const txCount = await realHarness.pg.query<{ total: number }>(
            `SELECT count(*)::int AS total FROM "Transactions" WHERE "companyId" = $1 AND "deletedAt" IS NULL`,
            [owner.company.id]
        );
        expect(txCount.rows[0]?.total).toBe(2);
        await vi.waitFor(
            async () => {
                const completedJob = await queue.getJob(syncId);
                expect(await completedJob?.getState()).toBe('completed');
            },
            { timeout: 10_000, interval: 50 }
        );
    });

    it('primeira importação sai com atraso de 1s sem volta por trava ocupada, e trava presa devolve o job em 10s', async () => {
        const owner: Account = await realHarness.signUp('fila-real-sync-atraso');
        mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const started = await realHarness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        const connId: string = started.body.connection.id;
        const stored = await realHarness.pg.query<{ externalItemId: string; authorizationRequestedAt: Date }>(
            'SELECT "externalItemId", "authorizationRequestedAt" FROM "BankConnections" WHERE "id" = $1',
            [connId]
        );
        const itemId: string = stored.rows[0]?.externalItemId ?? '';
        const requestedAt: Date = stored.rows[0]?.authorizationRequestedAt ?? new Date();
        const syncId: string = `bank-sync-${connId}-initial-${String(requestedAt.getTime())}`;
        mockDriver.registerItem({
            id: itemId,
            clientUserId: connId,
            status: 'UPDATED',
            executionStatus: 'SUCCESS',
            accountKeys: ['nubank-checking']
        });

        const checked = await realHarness.call<CheckBody>(owner.token, 'POST', `${CONNECTIONS}/${connId}/check`);
        expect(checked.status).toBe(200);
        expect(checked.body.connection.status).toBe('active');

        await vi.waitFor(
            async () => {
                const row = await realHarness.pg.query<{ lastSuccessAt: Date | null }>(
                    'SELECT "lastSuccessAt" FROM "BankConnections" WHERE "id" = $1',
                    [connId]
                );
                const current = await queue.getJob(syncId);
                expect(row.rows[0]?.lastSuccessAt).not.toBeNull();
                expect(await current?.getState()).toBe('completed');
            },
            { timeout: 15_000, interval: 50 }
        );
        const completedJob = await queue.getJob(syncId);
        const runs = await realHarness.pg.query<{ status: string }>('SELECT "status" FROM "BankSyncRuns" WHERE "connectionId" = $1', [
            connId
        ]);
        expect(completedJob?.opts.delay).toBe(1000);
        expect((completedJob?.data as { busyYields?: number } | undefined)?.busyYields ?? 0).toBe(0);
        expect(runs.rows).toEqual([{ status: 'succeeded' }]);

        mockDriver.configureConnector(MOCK_CONNECTOR_ITAU, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const stuck = await realHarness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_ITAU,
            cpf: VALID_CPF
        });
        const stuckId: string = stuck.body.connection.id;
        const stuckStored = await realHarness.pg.query<{ externalItemId: string; authorizationRequestedAt: Date }>(
            'SELECT "externalItemId", "authorizationRequestedAt" FROM "BankConnections" WHERE "id" = $1',
            [stuckId]
        );
        const stuckItemId: string = stuckStored.rows[0]?.externalItemId ?? '';
        const stuckRequestedAt: Date = stuckStored.rows[0]?.authorizationRequestedAt ?? new Date();
        const stuckSyncId: string = `bank-sync-${stuckId}-initial-${String(stuckRequestedAt.getTime())}`;
        mockDriver.registerItem({
            id: stuckItemId,
            clientUserId: stuckId,
            status: 'UPDATED',
            executionStatus: 'SUCCESS',
            accountKeys: ['itau-checking']
        });

        const stuckCheck = await realHarness.call<CheckBody>(owner.token, 'POST', `${CONNECTIONS}/${stuckId}/check`);
        expect(stuckCheck.status).toBe(200);
        expect(stuckCheck.body.connection.status).toBe('active');

        const stuckLockKey: string = `bank-auth:connection:${stuckId.toLowerCase()}`;
        expect(await redis.acquireLock(stuckLockKey, 60_000, 'processo-caido')).toBe(true);
        try {
            await vi.waitFor(
                async () => {
                    const current = await queue.getJob(stuckSyncId);
                    expect(await current?.getState()).toBe('delayed');
                    expect((current?.data as { busyYields?: number } | undefined)?.busyYields).toBe(1);
                },
                { timeout: 10_000, interval: 50 }
            );
            const delayedJob = await queue.getJob(stuckSyncId);
            expect(delayedJob?.delay).toBeGreaterThanOrEqual(8_000);
            expect(delayedJob?.delay).toBeLessThanOrEqual(10_000);
            const runsWhileStuck = await realHarness.pg.query<{ total: number }>(
                'SELECT count(*)::int AS total FROM "BankSyncRuns" WHERE "connectionId" = $1',
                [stuckId]
            );
            expect(runsWhileStuck.rows[0]?.total).toBe(0);
        } finally {
            await redis.releaseLock(stuckLockKey, 'processo-caido');
        }

        await (await queue.getJob(stuckSyncId))?.promote();
        await vi.waitFor(
            async () => {
                const row = await realHarness.pg.query<{ lastSuccessAt: Date | null }>(
                    'SELECT "lastSuccessAt" FROM "BankConnections" WHERE "id" = $1',
                    [stuckId]
                );
                expect(row.rows[0]?.lastSuccessAt).not.toBeNull();
            },
            { timeout: 10_000, interval: 50 }
        );
    });
});
