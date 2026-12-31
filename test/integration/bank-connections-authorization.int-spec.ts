import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../src/core/context/app-context.port';
import { LogService } from '../../src/core/observability/log.service';
import { ConnectionSyncApplication } from '../../src/modules/bank-connections/application/connection-sync.application';
import { ConnectionsApplication } from '../../src/modules/bank-connections/application/connections.application';
import { SyncFanoutApplication } from '../../src/modules/bank-connections/application/sync-fanout.application';
import { BankConnectionDomain } from '../../src/modules/bank-connections/domain/bank-connection.domain';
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
import { MalvoInstitutionsService } from '../../src/modules/bank-connections/services/malvo-institutions.service';
import { MESSAGE_TYPES } from '../../src/shared/constants/queues.constants';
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
    let connectionDomain: BankConnectionDomain;

    beforeAll(async () => {
        harness = await AllocationHarness.start('bank_auth', publisher);
        mockDriver = harness.app.get(MockMalvoClientDriver, { strict: false });
        client = harness.app.get(MalvoClientPort, { strict: false });
        institutions = harness.app.get(MalvoInstitutionsService, { strict: false });
        application = harness.app.get(ConnectionsApplication, { strict: false });
        syncApplication = harness.app.get(ConnectionSyncApplication, { strict: false });
        fanout = harness.app.get(SyncFanoutApplication, { strict: false });
        connectionDomain = harness.app.get(BankConnectionDomain, { strict: false });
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
        expect(publisher.published.filter((message) => message.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(1);

        const serializedAudit: string = JSON.stringify({ logs: logCalls, queue: publisher.published, db: dbRow.rows });
        expect(serializedAudit).not.toContain(VALID_CPF);
        expect(serializedAudit).not.toContain(VALID_CPF_DIGITS);
        expect(serializedAudit).not.toContain(secretUrl);
        expect(serializedAudit).not.toContain('secret-998877');
        infoSpy.mockRestore();
        warnSpy.mockRestore();
    });

    it('garante única conexão aguardando no banco, 409 na criação, recomeço encerra o anterior e timeout mantém aguardando', async () => {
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

        const duringCreation = await harness.call<ProblemBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_ITAU,
            cpf: VALID_CPF
        });
        expect(duringCreation).toMatchObject({ status: 409, body: { type: 'connections.creation_in_progress' } });

        const itauRow = await harness.pg.query<{ id: string; externalItemId: string | null; status: string }>(
            `SELECT "id", "externalItemId", "status" FROM "BankConnections"
             WHERE "companyId" = $1 AND "connectorId" = $2 AND "deletedAt" IS NULL`,
            [owner.company.id, MOCK_CONNECTOR_ITAU]
        );
        expect(itauRow.rows).toHaveLength(1);
        expect(itauRow.rows[0]).toMatchObject({ externalItemId: null, status: 'awaiting_authorization' });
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
        const originalGetItem = client.getItem.bind(client);
        const getSpy = vi.spyOn(client, 'getItem').mockImplementationOnce(async (session, targetItemId) => {
            const item = await originalGetItem(session, targetItemId);
            await harness.call(owner.token, 'POST', `${CONNECTIONS}/${connId}/reauthorize`);
            return item;
        });
        try {
            await runAsWorker(async () => syncApplication.handle({ connectionId: connId, companyId: owner.company.id, trigger: 'manual' }));
        } finally {
            getSpy.mockRestore();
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

        const failCreateSpy = vi.spyOn(client, 'createItem').mockRejectedValueOnce(new MalvoUnavailableError('server_error', 504, null));
        try {
            const uncertain = await harness.call<ProblemBody>(owner.token, 'POST', CONNECTIONS, {
                connectorId: MOCK_CONNECTOR_ITAU,
                cpf: VALID_CPF
            });
            expect(uncertain.status).toBe(503);
        } finally {
            failCreateSpy.mockRestore();
        }
        const stuckRows = await harness.pg.query<{ id: string }>(
            `SELECT "id" FROM "BankConnections"
             WHERE "companyId" = $1 AND "connectorId" = $2 AND "status" = 'awaiting_authorization' AND "deletedAt" IS NULL`,
            [owner.company.id, MOCK_CONNECTOR_ITAU]
        );
        const stuckId: string = stuckRows.rows[0]?.id ?? '';
        expect(stuckId.length).toBeGreaterThan(0);

        await harness.pg.query(`UPDATE "BankConnections" SET "authorizationRequestedAt" = now() - interval '61 minutes' WHERE "id" = $1`, [
            stuckId
        ]);
        const freshItau = await harness.call<AuthorizationBody>(owner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_ITAU,
            cpf: VALID_CPF
        });
        expect(freshItau.status).toBe(201);
        const freshId: string = freshItau.body.connection.id;
        const oldStuckStatus = await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [
            stuckId
        ]);
        expect(oldStuckStatus.rows[0]?.status).toBe('expired');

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
        const intactFresh = await harness.pg.query<{ status: string; deletedAt: Date | null }>(
            'SELECT "status", "deletedAt" FROM "BankConnections" WHERE "id" = $1',
            [freshId]
        );
        expect(intactFresh.rows[0]).toEqual({ status: 'awaiting_authorization', deletedAt: null });

        await harness.pg.query(`UPDATE "BankConnections" SET "authorizationRequestedAt" = now() - interval '61 minutes' WHERE "id" = $1`, [
            freshId
        ]);
        await runAsWorker(async () => fanout.handleTick());
        const afterRecentTick = await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [
            freshId
        ]);
        expect(afterRecentTick.rows[0]?.status).toBe('awaiting_authorization');

        await harness.pg.query(`UPDATE "BankConnections" SET "authorizationRequestedAt" = now() - interval '25 hours' WHERE "id" = $1`, [
            freshId
        ]);
        await runAsWorker(async () => fanout.handleTick());
        const afterTick = await harness.pg.query<{ status: string; statusReason: string | null }>(
            'SELECT "status", "statusReason" FROM "BankConnections" WHERE "id" = $1',
            [freshId]
        );
        expect(afterTick.rows[0]).toEqual({ status: 'expired', statusReason: 'authorization_expired' });
    });

    it('corrida no Postgres: recomeço contra /check devolve 409 sem apagar Item ativo e duas renovações simultâneas geram 200 e 409', async () => {
        const restartOwner: Account = await harness.signUp('corrida-check-recomeco');
        mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const started = await harness.call<AuthorizationBody>(restartOwner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf: VALID_CPF
        });
        const connId: string = started.body.connection.id;
        const itemRow = await harness.pg.query<{ externalItemId: string }>(
            'SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1',
            [connId]
        );
        const itemId: string = itemRow.rows[0]?.externalItemId ?? '';
        mockDriver.registerItem({ id: itemId, clientUserId: connId, status: 'UPDATED', executionStatus: 'SUCCESS' });

        const originalHasHistory = connectionDomain.hasHistory.bind(connectionDomain);
        let markInHistory: () => void = () => undefined;
        const enteredHistory: Promise<void> = new Promise<void>((resolve) => {
            markInHistory = resolve;
        });
        let releaseHistory: () => void = () => undefined;
        const historyGate: Promise<void> = new Promise<void>((resolve) => {
            releaseHistory = resolve;
        });
        const historySpy = vi.spyOn(connectionDomain, 'hasHistory').mockImplementationOnce(async (connection) => {
            const result: boolean = await originalHasHistory(connection);
            markInHistory();
            await historyGate;
            return result;
        });
        const deleteSpy = vi.spyOn(client, 'deleteItem');
        try {
            const restartRequest = harness.call<ProblemBody>(restartOwner.token, 'POST', CONNECTIONS, {
                connectorId: MOCK_CONNECTOR_NUBANK,
                cpf: VALID_CPF
            });
            await enteredHistory;
            const checkResult = await harness.call<CheckBody>(restartOwner.token, 'POST', `${CONNECTIONS}/${connId}/check`);
            expect(checkResult.status).toBe(200);
            expect(checkResult.body.connection.status).toBe('active');
            releaseHistory();
            const restartResult = await restartRequest;
            expect(restartResult).toMatchObject({ status: 409, body: { type: 'connections.creation_in_progress' } });
            expect(deleteSpy).not.toHaveBeenCalled();
            expect(mockDriver.deletedItemIds()).not.toContain(itemId.toLowerCase());
        } finally {
            releaseHistory();
            historySpy.mockRestore();
            deleteSpy.mockRestore();
        }
        const activeRow = await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [connId]);
        expect(activeRow.rows[0]?.status).toBe('active');

        const renewOwner: Account = await harness.signUp('corrida-renovacao');
        const toRenew = await harness.call<AuthorizationBody>(renewOwner.token, 'POST', CONNECTIONS, {
            connectorId: MOCK_CONNECTOR_ITAU,
            cpf: VALID_CPF
        });
        const renewId: string = toRenew.body.connection.id;
        const renewItemRow = await harness.pg.query<{ externalItemId: string }>(
            'SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1',
            [renewId]
        );
        const renewItemId: string = renewItemRow.rows[0]?.externalItemId ?? '';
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
        let arrivedReauths: number = 0;
        let releaseBothReauths: () => void = () => undefined;
        const reauthBarrier: Promise<void> = new Promise<void>((resolve) => {
            releaseBothReauths = resolve;
        });
        const reauthSpy = vi.spyOn(client, 'reauthorizeItem').mockImplementation(async (session, targetItemId, redirect) => {
            const renewed = await originalReauth(session, targetItemId, redirect);
            arrivedReauths += 1;
            if (arrivedReauths === 2) {
                releaseBothReauths();
            }
            await reauthBarrier;
            return renewed;
        });
        try {
            const [firstRenew, secondRenew] = await Promise.all([
                harness.call<Partial<AuthorizationBody & ProblemBody>>(renewOwner.token, 'POST', `${CONNECTIONS}/${renewId}/reauthorize`),
                harness.call<Partial<AuthorizationBody & ProblemBody>>(renewOwner.token, 'POST', `${CONNECTIONS}/${renewId}/reauthorize`)
            ]);
            expect([firstRenew.status, secondRenew.status].sort((left, right) => left - right)).toEqual([200, 409]);
            const winner = firstRenew.status === 200 ? firstRenew : secondRenew;
            const loser = firstRenew.status === 409 ? firstRenew : secondRenew;
            expect(winner.body.authorizationUrl).toBe('https://bank.example/reauth-concurrent');
            expect(loser.body.type).toBe('connections.creation_in_progress');
            expect(loser.body.authorizationUrl).toBeUndefined();
        } finally {
            releaseBothReauths();
            reauthSpy.mockRestore();
        }
        const renewedRow = await harness.pg.query<{ status: string }>('SELECT "status" FROM "BankConnections" WHERE "id" = $1', [renewId]);
        expect(renewedRow.rows[0]?.status).toBe('awaiting_authorization');
    });
});
