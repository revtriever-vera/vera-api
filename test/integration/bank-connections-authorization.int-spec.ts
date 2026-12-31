import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../src/core/context/app-context.port';
import { LogService } from '../../src/core/observability/log.service';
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
import { MalvoClientPort } from '../../src/modules/bank-connections/ports/malvo-client.port';
import { MalvoInstitutionsService } from '../../src/modules/bank-connections/services/malvo-institutions.service';
import { MESSAGE_TYPES } from '../../src/shared/constants/queues.constants';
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
    let fanout: SyncFanoutApplication;

    beforeAll(async () => {
        harness = await AllocationHarness.start('bank_auth', publisher);
        mockDriver = harness.app.get(MockMalvoClientDriver, { strict: false });
        client = harness.app.get(MalvoClientPort, { strict: false });
        institutions = harness.app.get(MalvoInstitutionsService, { strict: false });
        application = harness.app.get(ConnectionsApplication, { strict: false });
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
        const storedItem = await harness.pg.query<{ externalItemId: string }>(
            'SELECT "externalItemId" FROM "BankConnections" WHERE "id" = $1',
            [connectionId]
        );
        const externalItemId: string = storedItem.rows[0]?.externalItemId ?? '';

        await runAsWorker(async () =>
            application.handleScheduledCheck({ connectionId, companyId: owner.company.id, stepMinutes: 60, final: true })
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
});
