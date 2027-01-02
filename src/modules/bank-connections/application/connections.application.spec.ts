import { describe, expect, it, vi } from 'vitest';
import { buildFixture, COMPANY_ID, Fixture, ITEM_ITAU, ITEM_NUBANK } from '../../../../test/support/bank-connections-fakes';
import { MESSAGE_TYPES } from '../../../shared/constants/queues.constants';
import {
    MOCK_CONNECTOR_NUBANK,
    MOCK_CONNECTOR_OFFLINE,
    MOCK_CONNECTOR_PASSWORD,
    MOCK_CONNECTOR_PJ,
    MOCK_CONNECTOR_SANDBOX
} from '../drivers/mock-malvo-client.driver';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoNotFoundError, MalvoRequestRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';

const VALID_CPF: string = '529.982.247-25';

function checkPayloadOf(
    connectionId: string,
    requestedAt: Date | null,
    stepMinutes: number,
    final: boolean,
    companyId: string = COMPANY_ID
): Record<string, unknown> {
    return {
        connectionId,
        companyId,
        authorizationRequestedAt: (requestedAt ?? new Date()).toISOString(),
        stepMinutes,
        final
    };
}

describe('ConnectionsApplication', () => {
    it('lista conexões da Malvo com credentials.configured=false e sem chamar o fornecedor', async () => {
        const fixture: Fixture = buildFixture();
        const connection = fixture.seedConnection({ externalItemId: ITEM_NUBANK, connectorName: 'Nubank' });
        fixture.links.link(connection.id, 'account-1');
        fixture.runs.rows.push({
            id: 'run-1',
            companyId: COMPANY_ID,
            connectionId: connection.id,
            trigger: 'initial',
            status: 'running',
            accounts: 0,
            fetched: 0,
            inserted: 3,
            updated: 0,
            duplicates: 0,
            failureCode: null,
            startedAt: new Date('2026-10-11T10:00:00.000Z'),
            finishedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            deletedAt: null
        });
        const authenticate = vi.spyOn(fixture.client, 'authenticate');
        const getItem = vi.spyOn(fixture.client, 'getItem');

        const overview = await fixture.connectionsApplication.overview();

        expect(authenticate).not.toHaveBeenCalled();
        expect(getItem).not.toHaveBeenCalled();
        expect(overview.credentials).toEqual({
            configured: false,
            clientIdHint: null,
            status: null,
            lastVerifiedAt: null,
            updatedAt: null
        });
        expect(overview.connections).toHaveLength(1);
        expect(overview.connections[0]).toMatchObject({
            id: connection.id,
            itemIdHint: '0000…a001',
            connectorName: 'Nubank',
            institutionLogoUrl: expect.stringMatching(/^\/spending\/institution-logos\/[\w-]+\.sig-/) as string,
            syncing: true,
            accounts: [{ accountId: 'account-1', name: 'Conta account-1', kind: 'checking', numberLast4: '1234' }],
            lastRun: {
                trigger: 'initial',
                status: 'running',
                startedAt: '2026-10-11T10:00:00.000Z',
                finishedAt: null,
                inserted: 3,
                failureCode: null
            }
        });
    });

    it('uses the same local bank logo for a connector and a connection missing provider artwork', async () => {
        const fixture = buildFixture();
        fixture.seedConnection({ externalItemId: ITEM_ITAU, connectorName: 'Itaú', institutionLogoUrl: null });
        fixture.mockDriver.registerConnectors([
            {
                id: 500,
                name: 'Banco Itau',
                institutionLogoUrl: null,
                country: 'BR',
                type: 'PERSONAL_BANK',
                credentialNames: ['cpf'],
                isSandbox: false,
                healthStatus: 'ONLINE'
            }
        ]);
        const overview = await fixture.connectionsApplication.overview();
        const catalog = await fixture.institutions.list();
        const logo = '/spending/institution-logos/itau-unibanco';
        expect(overview.connections).toMatchObject([{ institutionLogoUrl: logo }]);
        expect(catalog.institutions).toMatchObject([{ logoUrl: logo }]);
    });

    it('omite conexões antigas da Pluggy na listagem e funciona com o driver em off', async () => {
        const fixture: Fixture = buildFixture({ config: { MALVO_DRIVER: 'off' } });
        const malvo = fixture.seedConnection({ externalItemId: ITEM_NUBANK, connectorName: 'Nubank' });
        fixture.connections.seed({ provider: 'pluggy', externalItemId: ITEM_ITAU, connectorName: 'Itaú Legado' });

        const overview = await fixture.connectionsApplication.overview();

        expect(overview.credentials.configured).toBe(false);
        expect(overview.connections.map((entry) => entry.id)).toEqual([malvo.id]);
    });

    it('desconecta uma conexão sem apagar o histórico, cancela verificações agendadas da versão atual e funciona em off', async () => {
        const fixture: Fixture = buildFixture({ config: { MALVO_DRIVER: 'off' } });
        const requestedAt: Date = new Date('2026-12-31T10:00:00.000Z');
        const version: string = String(requestedAt.getTime());
        const first = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorName: 'Nubank',
            authorizationRequestedAt: requestedAt
        });
        const second = fixture.seedConnection({ externalItemId: ITEM_ITAU, connectorName: 'Itaú' });
        fixture.links.link(first.id, 'account-1');

        await fixture.connectionsApplication.disconnect(first.id, false);

        expect(fixture.connections.rows[0]).toMatchObject({ status: 'disconnected' });
        expect(fixture.connections.rows[1]).toMatchObject({ status: 'active' });
        expect(fixture.accountService.removeProviderAccounts).not.toHaveBeenCalled();
        expect(fixture.publisher.removed.map((entry) => entry.jobId)).toEqual([
            `bank-auth-check-${first.id}-${version}-2m`,
            `bank-auth-check-${first.id}-${version}-10m`,
            `bank-auth-check-${first.id}-${version}-30m`,
            `bank-auth-check-${first.id}-${version}-60m`
        ]);
        expect((await fixture.connectionsApplication.overview()).connections.map((entry) => entry.id)).toEqual([second.id]);
    });

    it('desconecta com purge mandando apagar as contas da conexão', async () => {
        const fixture: Fixture = buildFixture();
        const target = fixture.seedConnection({ externalItemId: ITEM_NUBANK });
        fixture.links.link(target.id, 'account-1');

        await fixture.connectionsApplication.disconnect(target.id, true);

        expect(fixture.accountService.removeProviderAccounts).toHaveBeenCalledWith(['account-1']);
    });

    it('desconectar conexão inexistente ou legada da Pluggy devolve 404', async () => {
        const fixture: Fixture = buildFixture();
        const legacy = fixture.connections.seed({ provider: 'pluggy', externalItemId: ITEM_ITAU });

        await expect(fixture.connectionsApplication.disconnect('inexistente', false)).rejects.toMatchObject({
            code: 'connections.connection_not_found',
            status: 404
        });
        await expect(fixture.connectionsApplication.disconnect(legacy.id, false)).rejects.toMatchObject({
            code: 'connections.connection_not_found',
            status: 404
        });
    });

    it('inicia conexão em awaiting_authorization, agenda verificações antes de chamar a Malvo e grava authorizationRequestedAt', async () => {
        const fixture: Fixture = buildFixture({ config: { APP_URL: 'https://app.vera.example' } });
        fixture.mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING',
            authorizationUrl: 'https://bank.example/oauth/start?token=1'
        });
        const originalCreate = fixture.client.createItem.bind(fixture.client);
        let scheduledBeforeCreate: number = 0;
        const createSpy = vi.spyOn(fixture.client, 'createItem').mockImplementation(async (session, input) => {
            scheduledBeforeCreate = fixture.publisher.published.filter(
                (entry) => entry.type === MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested
            ).length;
            return originalCreate(session, input);
        });

        const started = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);

        expect(scheduledBeforeCreate).toBe(4);
        expect(started.authorizationUrl).toBe('https://bank.example/oauth/start?token=1');
        expect(started.connection.status).toBe('awaiting_authorization');
        expect(fixture.connections.rows[0]?.authorizationRequestedAt).toBeInstanceOf(Date);
        expect(createSpy).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                connectorId: MOCK_CONNECTOR_NUBANK,
                clientUserId: started.connection.id,
                oauthRedirectUri: `https://app.vera.example/bank-return?connection=${started.connection.id}`
            })
        );
        const scheduled = fixture.publisher.published.filter(
            (entry) => entry.type === MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested
        );
        expect(scheduled.map((entry) => entry.options?.delayMs)).toEqual([2 * 60_000, 10 * 60_000, 30 * 60_000, 60 * 60_000]);
        expect(scheduled.map((entry) => (entry.payload as { final: boolean }).final)).toEqual([false, false, false, true]);
    });

    it('se bindItem falhar depois de gravar a conexão, as verificações já foram agendadas e novo início desbloqueia após 60 min', async () => {
        const fixture: Fixture = buildFixture();
        const bindSpy = vi.spyOn(fixture.connections, 'applyStateIfMatches').mockRejectedValueOnce(new Error('pool closed'));

        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toThrow('pool closed');
        bindSpy.mockRestore();

        expect(
            fixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested)
        ).toHaveLength(4);
        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.creation_in_progress',
            status: 409
        });

        fixture.connections.rows[0] = {
            ...fixture.connections.rows[0]!,
            authorizationRequestedAt: new Date(Date.now() - 61 * 60_000)
        };
        const restarted = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        expect(restarted.connection.status).toBe('awaiting_authorization');
        expect(fixture.connections.rows[0]).toMatchObject({ status: 'disconnected', statusReason: null, deletedAt: expect.any(Date) });
        expect((await fixture.connectionsApplication.overview()).connections.map((entry) => entry.id)).toEqual([restarted.connection.id]);
    });

    it('omite oauthRedirectUri quando APP_URL não é https e aceita authorizationUrl nula', async () => {
        const fixture: Fixture = buildFixture({ config: { APP_URL: 'http://localhost:5173' } });
        const createSpy = vi.spyOn(fixture.client, 'createItem');

        const started = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);

        expect(started.authorizationUrl).toBeNull();
        expect(createSpy.mock.calls[0]?.[1].oauthRedirectUri).toBeNull();
    });

    it('rejeita CPF inválido, banco offline, banco não suportado e resposta com clientUserId diferente', async () => {
        const fixture: Fixture = buildFixture();

        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, '111.111.111-11')).rejects.toMatchObject({
            code: 'connections.invalid_cpf',
            status: 400
        });
        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_OFFLINE, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.institution_unavailable',
            status: 503
        });
        await expect(fixture.connectionsApplication.start(99999, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.institution_not_found',
            status: 404
        });
        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_PASSWORD, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.institution_not_found',
            status: 404
        });
        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_PJ, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.institution_not_found',
            status: 404
        });
        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_SANDBOX, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.institution_not_found',
            status: 404
        });

        fixture.mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            clientUserId: 'outro-dono',
            authorizationUrl: 'https://bank.example/foreign'
        });
        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.provider_unavailable',
            status: 503
        });
        expect(fixture.connections.rows[0]).toMatchObject({
            status: 'revoked',
            statusReason: 'item_owner_mismatch',
            externalItemId: null
        });
        expect(fixture.publisher.removed).toHaveLength(4);
    });

    it('recomeço sem histórico mantém prazo e verificações em 503, cancela ao substituir, revoga dono alheio e bloqueia histórico com 409', async () => {
        const fixture: Fixture = buildFixture();
        const first = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        const firstItemId: string = fixture.connections.rows[0]?.externalItemId ?? '';
        const initialVersion: Date | null = fixture.connections.rows[0]?.authorizationRequestedAt ?? null;

        const failDelete = vi
            .spyOn(fixture.client, 'deleteItem')
            .mockRejectedValueOnce(new MalvoUnavailableError('server_error', 503, null));
        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.provider_unavailable',
            status: 503
        });
        expect(fixture.connections.rows).toHaveLength(1);
        expect(fixture.connections.rows[0]).toMatchObject({
            id: first.connection.id,
            status: 'awaiting_authorization',
            authorizationRequestedAt: initialVersion,
            deletedAt: null
        });
        expect(fixture.publisher.removed).toHaveLength(0);
        expect(
            fixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested)
        ).toHaveLength(4);
        failDelete.mockRestore();

        const notFoundDelete = vi.spyOn(fixture.client, 'deleteItem').mockRejectedValueOnce(new MalvoNotFoundError());
        const second = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        notFoundDelete.mockRestore();
        const secondItemId: string = fixture.connections.rows[1]?.externalItemId ?? '';

        expect(second.connection.id).not.toBe(first.connection.id);
        expect(secondItemId).not.toBe(firstItemId);
        expect(fixture.connections.rows[0]).toMatchObject({ status: 'disconnected' });
        expect(fixture.publisher.removed).toHaveLength(4);

        fixture.links.link(second.connection.id, 'account-1');
        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.creation_in_progress',
            status: 409
        });
        expect(fixture.connections.rows[1]).toMatchObject({ status: 'awaiting_authorization', deletedAt: null });
        expect(fixture.mockDriver.deletedItemIds()).not.toContain(secondItemId.toLowerCase());

        const foreign = fixture.seedConnection(
            { externalItemId: ITEM_ITAU, connectorId: 201, connectorName: 'Itaú', status: 'awaiting_authorization' },
            'outro-dono'
        );
        const deleteSpy = vi.spyOn(fixture.client, 'deleteItem');
        await expect(fixture.connectionsApplication.start(201, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.provider_unavailable',
            status: 503
        });
        expect(deleteSpy).not.toHaveBeenCalled();
        deleteSpy.mockRestore();
        expect(fixture.connections.rows.find((row) => row.id === foreign.id)).toMatchObject({
            status: 'revoked',
            statusReason: 'item_owner_mismatch'
        });
        const cleanRetry = await fixture.connectionsApplication.start(201, VALID_CPF);
        expect(cleanRetry.connection.status).toBe('awaiting_authorization');
        expect(cleanRetry.connection.id).not.toBe(foreign.id);

        const withSuccessFixture: Fixture = buildFixture();
        const withSuccess = withSuccessFixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 201,
            connectorName: 'Itaú',
            status: 'awaiting_authorization',
            lastSuccessAt: new Date('2026-10-10T10:00:00.000Z')
        });
        await expect(withSuccessFixture.connectionsApplication.start(201, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.creation_in_progress',
            status: 409
        });
        expect(withSuccessFixture.connections.rows.find((row) => row.id === withSuccess.id)?.deletedAt).toBeNull();
    });

    it('descarta e cancela verificações em qualquer falha na criação e libera nova tentativa imediata', async () => {
        for (const failure of [
            new MalvoUnavailableError('timeout', null, null),
            new MalvoUnavailableError('timeout', 201, null),
            new MalvoUnavailableError('server_error', 504, null),
            new MalvoUnavailableError('format_invalid', 201, null),
            new MalvoUnavailableError('unreachable', null, null)
        ]) {
            const fixture: Fixture = buildFixture();
            vi.spyOn(fixture.client, 'createItem').mockRejectedValueOnce(failure);
            await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
                code: 'connections.provider_unavailable',
                status: 503
            });
            expect(fixture.connections.rows[0]).toMatchObject({
                status: 'disconnected',
                statusReason: null,
                externalItemId: null
            });
            expect(fixture.connections.rows[0]?.deletedAt).not.toBeNull();
            expect(fixture.publisher.published).toHaveLength(4);
            expect(fixture.publisher.removed).toHaveLength(4);
            expect((await fixture.connectionsApplication.overview()).connections).toEqual([]);

            const retried = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
            expect(retried.connection.status).toBe('awaiting_authorization');
            expect(retried.connection.id).not.toBe(fixture.connections.rows[0]?.id);
            expect(fixture.connections.rows[1]?.externalItemId).not.toBeNull();
            expect((await fixture.connectionsApplication.overview()).connections.map((entry) => entry.id)).toEqual([retried.connection.id]);
        }

        const other: Fixture = buildFixture();
        const createSpy = vi
            .spyOn(other.client, 'createItem')
            .mockRejectedValueOnce(new MalvoRequestRejectedError(400))
            .mockRejectedValueOnce(new MalvoRequestRejectedError(422))
            .mockRejectedValueOnce(new MalvoAuthRejectedError())
            .mockRejectedValueOnce(new MalvoAuthRejectedError())
            .mockRejectedValueOnce(new MalvoNotFoundError())
            .mockRejectedValueOnce(new MalvoUnavailableError('rate_limited', 429, 30));
        await expect(other.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.institution_unavailable',
            status: 503
        });
        await expect(other.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.institution_unavailable',
            status: 503
        });
        await expect(other.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.provider_unavailable',
            status: 503
        });
        await expect(other.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.institution_not_found',
            status: 404
        });
        await expect(other.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.provider_unavailable',
            status: 503,
            retryAfterSeconds: 30
        });
        expect(createSpy).toHaveBeenCalledTimes(6);
        expect(other.connections.rows.every((row) => row.status === 'disconnected' && row.deletedAt !== null)).toBe(true);
        expect(other.publisher.removed).toHaveLength(20);

        const authFail: Fixture = buildFixture();
        const now: number = Date.now();
        vi.useFakeTimers({ now });
        try {
            const authSpy = vi.spyOn(authFail.client, 'authenticate').mockResolvedValueOnce(new MalvoSession('k1'));
            await authFail.connectionsApplication.listInstitutions();
            vi.setSystemTime(now + 109 * 60_000);
            await authFail.connectionsApplication.listInstitutions();
            vi.setSystemTime(now + 111 * 60_000);
            authSpy.mockRejectedValueOnce(new MalvoUnavailableError('timeout', null, null));
            const createOnAuthFail = vi.spyOn(authFail.client, 'createItem');
            await expect(authFail.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
                code: 'connections.provider_unavailable',
                status: 503
            });
            expect(createOnAuthFail).not.toHaveBeenCalled();
            expect(authFail.connections.rows[0]).toMatchObject({ status: 'disconnected' });
            expect(authFail.connections.rows[0]?.deletedAt).not.toBeNull();
            expect(authFail.publisher.removed).toHaveLength(4);
        } finally {
            vi.useRealTimers();
        }
    });

    it('nova conexão tira da lista vencida sem histórico, mantém pendência de exclusão e preserva com histórico e de outra empresa', async () => {
        const fixture: Fixture = buildFixture();
        const otherCompanyId: string = '00000000-0000-4000-8000-0000000000c2';
        const expiredAt: Date = new Date('2026-12-30T10:00:00.000Z');
        const expiredNoHistory = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'expired',
            statusReason: 'authorization_expired',
            authorizationRequestedAt: expiredAt,
            lastSuccessAt: null
        });
        const pending = await fixture.pendingDeletionDomain.record({
            connectionId: expiredNoHistory.id,
            externalItemId: ITEM_NUBANK,
            reason: 'expired',
            expectedAuthorizationRequestedAt: expiredAt
        });
        const expiredWithSuccess = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'expired',
            statusReason: 'authorization_expired',
            lastSuccessAt: new Date('2026-10-10T10:00:00.000Z')
        });
        const expiredWithAccount = fixture.seedConnection({
            externalItemId: '00000000-0000-4000-8000-00000000a077',
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'expired',
            statusReason: 'authorization_expired',
            lastSuccessAt: null
        });
        fixture.links.link(expiredWithAccount.id, 'account-1');
        const expiredOtherCompany = fixture.seedConnection({
            companyId: otherCompanyId,
            externalItemId: '00000000-0000-4000-8000-00000000a078',
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'expired',
            statusReason: 'authorization_expired',
            lastSuccessAt: null
        });

        const started = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);

        expect((await fixture.connectionsApplication.overview()).connections.map((entry) => entry.id)).toEqual([
            expiredWithSuccess.id,
            expiredWithAccount.id,
            started.connection.id
        ]);
        expect(fixture.connections.rows.find((row) => row.id === expiredNoHistory.id)).toMatchObject({
            status: 'disconnected',
            statusReason: null,
            deletedAt: expect.any(Date)
        });
        expect(fixture.connections.rows.find((row) => row.id === expiredOtherCompany.id)).toMatchObject({
            status: 'expired',
            deletedAt: null
        });
        expect(fixture.pendingDeletions.rows).toHaveLength(1);

        expect(await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pending.id })).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
        expect(fixture.mockDriver.deletedItemIds()).toContain(ITEM_NUBANK.toLowerCase());
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        expect(fixture.connections.rows.find((row) => row.id === started.connection.id)).toMatchObject({
            status: 'awaiting_authorization',
            deletedAt: null
        });
    });

    it('se a conexão for removida durante createItem exclui o Item órfão e devolve 404; em markReauthorizing nulo devolve 404 sem excluir Item', async () => {
        const fixture: Fixture = buildFixture();
        fixture.mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            authorizationUrl: 'https://bank.example/never-return'
        });
        const originalCreate = fixture.client.createItem.bind(fixture.client);
        let createdItemId: string = '';
        vi.spyOn(fixture.client, 'createItem').mockImplementationOnce(async (session, input) => {
            const result = await originalCreate(session, input);
            createdItemId = result.item.id;
            await fixture.connectionsApplication.disconnect(input.clientUserId, false);
            return result;
        });

        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.connection_not_found',
            status: 404
        });
        expect(fixture.mockDriver.deletedItemIds()).toContain(createdItemId.toLowerCase());

        const reauthFixture: Fixture = buildFixture();
        const expired = reauthFixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'expired',
            statusReason: 'authorization_expired'
        });
        reauthFixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: expired.id,
            status: 'OUTDATED',
            reauthorizeUrl: 'https://bank.example/never-reauth',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS'
        });
        const originalReauth = reauthFixture.client.reauthorizeItem.bind(reauthFixture.client);
        vi.spyOn(reauthFixture.client, 'reauthorizeItem').mockImplementationOnce(async (session, itemId, redirect) => {
            const result = await originalReauth(session, itemId, redirect);
            await reauthFixture.connectionDomain.disconnect(expired.id);
            return result;
        });

        await expect(reauthFixture.connectionsApplication.reauthorize(expired.id)).rejects.toMatchObject({
            code: 'connections.connection_not_found',
            status: 404
        });
        expect(reauthFixture.mockDriver.deletedItemIds()).not.toContain(ITEM_NUBANK.toLowerCase());
        expect(reauthFixture.publisher.published).toHaveLength(0);
    });

    it('check espera UPDATED antes da última, conclui UPDATING em coleta na última e após 60 min lê o Item ou conclui na renovação', async () => {
        const fixture: Fixture = buildFixture();
        fixture.mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const started = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        const itemId: string = fixture.connections.rows[0]?.externalItemId ?? '';
        const requestedAt: Date | null = fixture.connections.rows[0]?.authorizationRequestedAt ?? null;
        fixture.mockDriver.registerItem({
            id: itemId,
            clientUserId: started.connection.id,
            status: 'UPDATING',
            executionStatus: 'ACCOUNTS_IN_PROGRESS'
        });

        const stillSyncing = await fixture.connectionsApplication.check(started.connection.id);
        expect(stillSyncing.connection.status).toBe('awaiting_authorization');
        expect(fixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(0);

        await fixture.connectionsApplication.handleScheduledCheck(checkPayloadOf(started.connection.id, requestedAt, 60, true));
        expect(fixture.connections.rows[0]?.status).toBe('active');
        expect(fixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(1);
        expect(fixture.publisher.removed).toHaveLength(4);

        const overdueFixture: Fixture = buildFixture();
        const overdueAt: Date = new Date(Date.now() - 61 * 60_000);
        const overdueReady = overdueFixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt
        });
        overdueFixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: overdueReady.id,
            status: 'UPDATING',
            executionStatus: 'ACCOUNTS_IN_PROGRESS'
        });

        const checkedReady = await overdueFixture.connectionsApplication.check(overdueReady.id);
        expect(checkedReady.connection.status).toBe('active');
        expect(
            overdueFixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)
        ).toHaveLength(1);

        const overdueForReauth = overdueFixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 201,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt
        });
        overdueFixture.mockDriver.registerItem({
            id: ITEM_ITAU,
            clientUserId: overdueForReauth.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });
        const reauthSpy = vi.spyOn(overdueFixture.client, 'reauthorizeItem');
        const concludedByReauth = await overdueFixture.connectionsApplication.reauthorize(overdueForReauth.id);
        expect(concludedByReauth.connection.status).toBe('active');
        expect(concludedByReauth.authorizationUrl).toBeNull();
        expect(reauthSpy).not.toHaveBeenCalled();
        expect(
            overdueFixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)
        ).toHaveLength(2);

        const overdueOrphan = overdueFixture.seedConnection({
            externalItemId: null,
            connectorId: 202,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt
        });
        const checkedOverdue = await overdueFixture.connectionsApplication.check(overdueOrphan.id);
        expect(checkedOverdue.connection).toMatchObject({ status: 'expired', statusReason: 'authorization_expired' });
        await expect(overdueFixture.connectionsApplication.reauthorize(overdueOrphan.id)).rejects.toMatchObject({
            code: 'connections.item_not_found',
            status: 422
        });
    });

    it('se publishAll devolver 0 na verificação agendada devolve falha para retry; no /check não falha e renovar na mesma hora usa jobId distinto', async () => {
        const fixture: Fixture = buildFixture();
        const started = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        const itemId: string = fixture.connections.rows[0]?.externalItemId ?? '';
        const firstRequestedAt: Date | null = fixture.connections.rows[0]?.authorizationRequestedAt ?? null;
        fixture.mockDriver.registerItem({
            id: itemId,
            clientUserId: started.connection.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS',
            reauthorizeUrl: 'https://bank.example/reauth-same-hour'
        });
        const publishSpy = vi.spyOn(fixture.publisher, 'publish').mockRejectedValueOnce(new Error('redis down'));

        const active = await fixture.connectionsApplication.check(started.connection.id);
        expect(active.connection.status).toBe('active');
        expect(fixture.publisher.removed).toHaveLength(0);

        publishSpy.mockRejectedValueOnce(new Error('redis still down'));
        const retryFailed = await fixture.connectionsApplication.handleScheduledCheck(
            checkPayloadOf(started.connection.id, firstRequestedAt, 60, true)
        );
        expect(retryFailed.failure).toMatchObject({ code: 'connections.sync_unavailable' });
        expect(fixture.publisher.removed).toHaveLength(0);

        const retryOk = await fixture.connectionsApplication.handleScheduledCheck(
            checkPayloadOf(started.connection.id, firstRequestedAt, 60, true)
        );
        publishSpy.mockRestore();
        expect(retryOk).toEqual({ retryAfterSeconds: null, failure: null });
        expect(fixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(1);
        expect(fixture.publisher.removed).toHaveLength(4);

        const finalFixture: Fixture = buildFixture();
        const finalStarted = await finalFixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        const finalItemId: string = finalFixture.connections.rows[0]?.externalItemId ?? '';
        const finalRequestedAt: Date | null = finalFixture.connections.rows[0]?.authorizationRequestedAt ?? null;
        finalFixture.mockDriver.registerItem({
            id: finalItemId,
            clientUserId: finalStarted.connection.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });
        vi.spyOn(finalFixture.publisher, 'publish').mockRejectedValueOnce(new Error('redis down on final'));
        const finalFailed = await finalFixture.connectionsApplication.handleScheduledCheck(
            checkPayloadOf(finalStarted.connection.id, finalRequestedAt, 60, true)
        );
        expect(finalFixture.connections.rows[0]?.status).toBe('active');
        expect(finalFailed.failure).toMatchObject({ code: 'connections.sync_unavailable' });
        expect(finalFixture.publisher.removed).toHaveLength(0);

        fixture.connections.setStatus(started.connection.id, 'needs_attention', 'outdated');
        await fixture.connectionsApplication.reauthorize(started.connection.id);
        const secondRequestedAt: Date | null = fixture.connections.rows[0]?.authorizationRequestedAt ?? null;
        fixture.mockDriver.registerItem({
            id: itemId,
            clientUserId: started.connection.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });
        await fixture.connectionsApplication.check(started.connection.id);

        const allInitialJobIds: (string | undefined)[] = fixture.publisher.published
            .filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)
            .map((entry) => entry.options?.jobId);
        expect(allInitialJobIds).toHaveLength(2);
        expect(allInitialJobIds[0]).toBe(`bank-sync-${started.connection.id}-initial-${String(firstRequestedAt?.getTime())}`);
        expect(allInitialJobIds[1]).toBe(`bank-sync-${started.connection.id}-initial-${String(secondRequestedAt?.getTime())}`);
        expect(allInitialJobIds[0]).not.toBe(allInitialJobIds[1]);
    });

    it('verificação agendada ignora tentativa antiga (versão diferente), vence na última tentativa com falha e trata expiração/falha', async () => {
        const fixture: Fixture = buildFixture();
        const t1: Date = new Date('2026-12-31T10:00:00.000Z');
        const t2: Date = new Date('2026-12-31T10:05:00.000Z');
        const awaiting = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t2
        });
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: awaiting.id,
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });

        await fixture.connectionsApplication.handleScheduledCheck(checkPayloadOf(awaiting.id, t1, 60, true), true);
        expect(fixture.connections.rows[0]?.status).toBe('awaiting_authorization');

        const unavailable: MalvoUnavailableError = new MalvoUnavailableError('server_error', 503, null);
        vi.spyOn(fixture.client, 'getItem').mockRejectedValueOnce(unavailable).mockRejectedValueOnce(unavailable);
        await fixture.connectionsApplication.handleScheduledCheck(checkPayloadOf(awaiting.id, t2, 60, true), false);
        expect(fixture.connections.rows[0]?.status).toBe('awaiting_authorization');
        await fixture.connectionsApplication.handleScheduledCheck(checkPayloadOf(awaiting.id, t2, 60, true), true);
        expect(fixture.connections.rows[0]).toMatchObject({ status: 'expired', statusReason: 'authorization_expired' });

        const loginErr = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 201,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t2
        });
        fixture.mockDriver.registerItem({
            id: ITEM_ITAU,
            clientUserId: loginErr.id,
            status: 'LOGIN_ERROR',
            executionStatus: 'LOGIN_ERROR'
        });
        await fixture.connectionsApplication.handleScheduledCheck(checkPayloadOf(loginErr.id, t2, 2, false));
        expect(fixture.connections.rows[1]).toMatchObject({ status: 'needs_attention', statusReason: 'login_error' });

        const orphan = fixture.seedConnection({
            externalItemId: null,
            connectorId: 202,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t2
        });
        await fixture.connectionsApplication.handleScheduledCheck(checkPayloadOf(orphan.id, t2, 10, false));
        expect(fixture.connections.rows[2]?.status).toBe('awaiting_authorization');
        await fixture.connectionsApplication.handleScheduledCheck(checkPayloadOf(orphan.id, t2, 60, true));
        expect(fixture.connections.rows[2]).toMatchObject({ status: 'expired', statusReason: 'authorization_expired' });
    });

    it('reauthorize não renova ativa com consentimento válido, renova expired/needs_attention/awaiting/consentimento vencido e libera vencida > 60 min', async () => {
        const fixture: Fixture = buildFixture({ config: { APP_URL: 'https://app.vera.example' } });
        const activeValid = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'active',
            consentExpiresAt: new Date(Date.now() + 86_400_000)
        });
        const reauthSpy = vi.spyOn(fixture.client, 'reauthorizeItem');
        const getSpy = vi.spyOn(fixture.client, 'getItem');

        const unchanged = await fixture.connectionsApplication.reauthorize(activeValid.id);
        expect(unchanged.authorizationUrl).toBeNull();
        expect(unchanged.connection.status).toBe('active');
        expect(reauthSpy).not.toHaveBeenCalled();
        expect(getSpy).not.toHaveBeenCalled();

        const activeExpiredConsent = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 201,
            status: 'active',
            consentExpiresAt: new Date(Date.now() - 60_000)
        });
        fixture.mockDriver.registerItem({
            id: ITEM_ITAU,
            clientUserId: activeExpiredConsent.id,
            status: 'UPDATED',
            reauthorizeUrl: 'https://bank.example/reauth-consent',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS'
        });
        const createSpy = vi.spyOn(fixture.client, 'createItem');

        const renewedConsent = await fixture.connectionsApplication.reauthorize(activeExpiredConsent.id);
        expect(createSpy).not.toHaveBeenCalled();
        expect(reauthSpy).toHaveBeenCalledWith(
            expect.anything(),
            ITEM_ITAU,
            `https://app.vera.example/bank-return?connection=${activeExpiredConsent.id}`
        );
        expect(renewedConsent.authorizationUrl).toBe('https://bank.example/reauth-consent');
        expect(renewedConsent.connection.status).toBe('awaiting_authorization');

        const awaitingRenewed = await fixture.connectionsApplication.reauthorize(activeExpiredConsent.id);
        expect(awaitingRenewed.connection.status).toBe('awaiting_authorization');

        const overdueBlocker = fixture.seedConnection({
            externalItemId: null,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: new Date(Date.now() - 61 * 60_000)
        });
        fixture.connections.setStatus(activeValid.id, 'expired', 'authorization_expired');
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: activeValid.id,
            status: 'OUTDATED',
            reauthorizeUrl: 'https://bank.example/reauth-after-overdue',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS'
        });
        const renewedAfterOverdue = await fixture.connectionsApplication.reauthorize(activeValid.id);
        expect(renewedAfterOverdue.connection.status).toBe('awaiting_authorization');
        expect(fixture.connections.rows.find((row) => row.id === overdueBlocker.id)?.status).toBe('expired');

        const revoked = fixture.seedConnection({ externalItemId: '00000000-0000-4000-8000-00000000a099', status: 'revoked' });
        await expect(fixture.connectionsApplication.reauthorize(revoked.id)).rejects.toMatchObject({
            code: 'connections.item_not_found',
            status: 422
        });
        await expect(fixture.connectionsApplication.reauthorize(crypto.randomUUID())).rejects.toMatchObject({
            code: 'connections.connection_not_found',
            status: 404
        });
    });

    it('verificação agendada ignora payload inválido, company diferente, driver off e devolve diretiva em falha transitória', async () => {
        const fixture: Fixture = buildFixture();
        const requestedAt: Date = new Date('2026-12-31T10:00:00.000Z');
        const awaiting = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: requestedAt
        });

        expect(await fixture.connectionsApplication.handleScheduledCheck({ connectionId: 'bad' })).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
        expect(
            await fixture.connectionsApplication.handleScheduledCheck(
                checkPayloadOf(awaiting.id, requestedAt, 2, false, crypto.randomUUID())
            )
        ).toEqual({ retryAfterSeconds: null, failure: null });

        const limited: MalvoUnavailableError = new MalvoUnavailableError('rate_limited', 429, 30);
        vi.spyOn(fixture.client, 'getItem').mockRejectedValueOnce(limited);
        expect(
            await fixture.connectionsApplication.handleScheduledCheck(checkPayloadOf(awaiting.id, requestedAt, 60, true), false)
        ).toEqual({ retryAfterSeconds: 30, failure: limited });
        expect(fixture.connections.rows[0]?.status).toBe('awaiting_authorization');

        const off: Fixture = buildFixture({ config: { MALVO_DRIVER: 'off' } });
        const offConn = off.seedConnection({
            externalItemId: ITEM_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: requestedAt
        });
        expect(await off.connectionsApplication.handleScheduledCheck(checkPayloadOf(offConn.id, requestedAt, 2, false))).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
        await expect(off.connectionsApplication.check(offConn.id)).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });
    });

    it('novo início devolve 409 sem chamar createItem quando tentativa vencida já está autorizada e publica importação inicial', async () => {
        const fixture: Fixture = buildFixture();
        const overdueAt: Date = new Date(Date.now() - 61 * 60_000);
        const overdue = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt
        });
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: overdue.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });
        const createSpy = vi.spyOn(fixture.client, 'createItem');

        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.creation_in_progress',
            status: 409
        });

        expect(createSpy).not.toHaveBeenCalled();
        expect(fixture.connections.rows).toHaveLength(1);
        expect(fixture.connections.rows[0]?.status).toBe('active');
        expect(
            fixture.publisher.published
                .filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)
                .map((entry) => entry.payload)
        ).toEqual([{ connectionId: overdue.id, companyId: COMPANY_ID, trigger: 'initial' }]);
    });

    it('reauthorize devolve 409 sem chamar reauthorizeItem quando outra tentativa vencida do mesmo banco já está autorizada e publica importação inicial', async () => {
        const fixture: Fixture = buildFixture();
        const overdueAt: Date = new Date(Date.now() - 61 * 60_000);
        const expired = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'expired',
            statusReason: 'authorization_expired'
        });
        const overdueBlocker = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt
        });
        fixture.mockDriver.registerItem({
            id: ITEM_ITAU,
            clientUserId: overdueBlocker.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });
        const reauthSpy = vi.spyOn(fixture.client, 'reauthorizeItem');

        await expect(fixture.connectionsApplication.reauthorize(expired.id)).rejects.toMatchObject({
            code: 'connections.creation_in_progress',
            status: 409
        });

        expect(reauthSpy).not.toHaveBeenCalled();
        expect(fixture.connections.rows.find((row) => row.id === expired.id)?.status).toBe('expired');
        expect(fixture.connections.rows.find((row) => row.id === overdueBlocker.id)?.status).toBe('active');
        expect(
            fixture.publisher.published
                .filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)
                .map((entry) => entry.payload)
        ).toEqual([{ connectionId: overdueBlocker.id, companyId: COMPANY_ID, trigger: 'initial' }]);
    });

    it('envia webhookUrl na criação do Item apenas quando MALVO_WEBHOOK_BASE_URL está configurada', async () => {
        const withWebhook: Fixture = buildFixture({ config: { MALVO_WEBHOOK_BASE_URL: 'https://api.vera.example' } });
        const withSpy = vi.spyOn(withWebhook.client, 'createItem');
        await withWebhook.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        expect(withSpy).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ webhookUrl: 'https://api.vera.example/webhooks/malvo' })
        );

        const withoutWebhook: Fixture = buildFixture({ config: { MALVO_WEBHOOK_BASE_URL: null } });
        const withoutSpy = vi.spyOn(withoutWebhook.client, 'createItem');
        await withoutWebhook.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        expect(withoutSpy).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ webhookUrl: null }));
    });

    it('reinício de tentativa vencida com OUTDATED/LOGIN_ERROR exclui antigo sem histórico, bloqueia com 409 com histórico e libera segunda escolha', async () => {
        const overdueAt: Date = new Date(Date.now() - 61 * 60_000);
        const noHistory: Fixture = buildFixture();
        const failedFirst = noHistory.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt
        });
        noHistory.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: failedFirst.id,
            status: 'LOGIN_ERROR',
            executionStatus: 'LOGIN_ERROR'
        });

        const restarted = await noHistory.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        expect(restarted.connection.id).not.toBe(failedFirst.id);
        expect(noHistory.mockDriver.deletedItemIds()).toContain(ITEM_NUBANK.toLowerCase());
        expect(noHistory.connections.rows.find((row) => row.id === failedFirst.id)).toMatchObject({ status: 'disconnected' });
        expect(noHistory.connections.rows.find((row) => row.id === failedFirst.id)?.deletedAt).not.toBeNull();

        const withHistory: Fixture = buildFixture();
        const overdueRenewal = withHistory.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 201,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt,
            lastSuccessAt: new Date(Date.now() - 86_400_000)
        });
        withHistory.mockDriver.registerItem({
            id: ITEM_ITAU,
            clientUserId: overdueRenewal.id,
            status: 'OUTDATED',
            executionStatus: 'LOGIN_ERROR'
        });
        const deleteSpy = vi.spyOn(withHistory.client, 'deleteItem');
        const createSpy = vi.spyOn(withHistory.client, 'createItem');

        await expect(withHistory.connectionsApplication.start(201, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.creation_in_progress',
            status: 409
        });
        expect(deleteSpy).not.toHaveBeenCalled();
        expect(createSpy).not.toHaveBeenCalled();
        expect(withHistory.connections.rows.find((row) => row.id === overdueRenewal.id)).toMatchObject({
            status: 'needs_attention',
            statusReason: 'outdated',
            deletedAt: null
        });

        const anotherAccount = await withHistory.connectionsApplication.start(201, VALID_CPF);
        expect(anotherAccount.connection.status).toBe('awaiting_authorization');
        expect(anotherAccount.connection.id).not.toBe(overdueRenewal.id);
        expect(deleteSpy).not.toHaveBeenCalled();
    });

    it('/check em conexão ativa ignora execução anterior ao pedido, não cancela checks enquanto roda e republica sem concluída/pendente', async () => {
        const fixture: Fixture = buildFixture();
        const started = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        const itemId: string = fixture.connections.rows[0]?.externalItemId ?? '';
        const requestedAt: Date = fixture.connections.rows[0]?.authorizationRequestedAt ?? new Date();
        fixture.mockDriver.registerItem({
            id: itemId,
            clientUserId: started.connection.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });
        const publishSpy = vi.spyOn(fixture.publisher, 'publish').mockRejectedValue(new Error('redis down'));

        const activated = await fixture.connectionsApplication.check(started.connection.id);
        expect(activated.connection.status).toBe('active');
        const exhaustedCheck = await fixture.connectionsApplication.handleScheduledCheck(
            checkPayloadOf(started.connection.id, requestedAt, 60, true),
            true
        );
        expect(exhaustedCheck.failure).toMatchObject({ code: 'connections.sync_unavailable' });
        publishSpy.mockRestore();

        await fixture.runs.begin(started.connection.id, 'daily', new Date(requestedAt.getTime() - 60_000));
        await fixture.connectionsApplication.check(started.connection.id);
        expect(fixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(1);
        expect(fixture.publisher.removed).toHaveLength(4);

        fixture.runs.rows.length = 0;
        fixture.publisher.removed.length = 0;
        await fixture.runs.begin(started.connection.id, 'initial', new Date(requestedAt.getTime() + 1000));
        await fixture.connectionsApplication.check(started.connection.id);
        expect(fixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(1);
        expect(fixture.publisher.removed).toHaveLength(0);

        fixture.runs.rows.length = 0;
        fixture.connections.rows[0] = { ...fixture.connections.rows[0]!, lastSuccessAt: new Date(requestedAt.getTime() + 2000) };
        await fixture.connectionsApplication.check(started.connection.id);
        expect(fixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(1);
        expect(fixture.publisher.removed).toHaveLength(4);
    });

    it('trava ocupada devolve estado atual no /check sem consultar Malvo, 409 no início/renovação (banco → conexão) e atraso sem falha na fila', async () => {
        const fixture: Fixture = buildFixture();
        const awaiting = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'awaiting_authorization'
        });
        const getSpy = vi.spyOn(fixture.client, 'getItem');
        const createSpy = vi.spyOn(fixture.client, 'createItem');
        const reauthSpy = vi.spyOn(fixture.client, 'reauthorizeItem');

        await fixture.lockRedis.acquireLock(`bank-auth:connection:${awaiting.id}`, 60_000, 'outro-worker');
        const checked = await fixture.connectionsApplication.check(awaiting.id);
        expect(checked.connection.status).toBe('awaiting_authorization');
        expect(getSpy).not.toHaveBeenCalled();

        await expect(fixture.connectionsApplication.reauthorize(awaiting.id)).rejects.toMatchObject({
            code: 'connections.creation_in_progress',
            status: 409
        });
        expect(reauthSpy).not.toHaveBeenCalled();

        const scheduled = await fixture.connectionsApplication.handleScheduledCheck(
            checkPayloadOf(awaiting.id, awaiting.authorizationRequestedAt, 10, false),
            true
        );
        expect(scheduled).toEqual({ retryAfterSeconds: 10, failure: null });

        await fixture.lockRedis.releaseLock(`bank-auth:connection:${awaiting.id}`, 'outro-worker');
        await fixture.lockRedis.acquireLock(`bank-auth:connector:${COMPANY_ID}:${String(MOCK_CONNECTOR_NUBANK)}`, 60_000, 'outro-start');
        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.creation_in_progress',
            status: 409
        });
        expect(createSpy).not.toHaveBeenCalled();

        await expect(fixture.connectionsApplication.reauthorize(awaiting.id)).rejects.toMatchObject({
            code: 'connections.creation_in_progress',
            status: 409
        });
        expect(reauthSpy).not.toHaveBeenCalled();

        const withoutConnector = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: null,
            status: 'needs_attention',
            statusReason: 'outdated'
        });
        fixture.mockDriver.registerItem({
            id: ITEM_ITAU,
            clientUserId: withoutConnector.id,
            status: 'OUTDATED',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS',
            reauthorizeUrl: 'https://bank.example/reauth-no-connector'
        });
        const lockAcquireSpy = vi.spyOn(fixture.lockRedis, 'acquireLock');
        const renewedNoConnector = await fixture.connectionsApplication.reauthorize(withoutConnector.id);
        expect(renewedNoConnector.authorizationUrl).toBe('https://bank.example/reauth-no-connector');
        expect(lockAcquireSpy.mock.calls.map((call) => call[0])).toEqual([`bank-auth:connection:${withoutConnector.id}`]);

        await fixture.lockRedis.releaseLock(`bank-auth:connector:${COMPANY_ID}:${String(MOCK_CONNECTOR_NUBANK)}`, 'outro-start');
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: awaiting.id,
            status: 'LOGIN_IN_PROGRESS',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS',
            reauthorizeUrl: 'https://bank.example/reauth-order'
        });
        lockAcquireSpy.mockClear();
        const renewedWithConnector = await fixture.connectionsApplication.reauthorize(awaiting.id);
        expect(renewedWithConnector.authorizationUrl).toBe('https://bank.example/reauth-order');
        expect(lockAcquireSpy.mock.calls.map((call) => call[0])).toEqual([
            `bank-auth:connector:${COMPANY_ID}:${String(MOCK_CONNECTOR_NUBANK)}`,
            `bank-auth:connection:${awaiting.id}`
        ]);
    });

    it('reauthorize de tentativa vencida sem histórico devolve 422 sem chamar renovação nem revogar e limpa no novo início; com histórico renova ou revoga se Item sumir', async () => {
        const fixture: Fixture = buildFixture();
        const overdueAt: Date = new Date(Date.now() - 61 * 60_000);
        const overdueNoHistory = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt,
            lastSuccessAt: null
        });
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: overdueNoHistory.id,
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const getItemSpy = vi.spyOn(fixture.client, 'getItem');
        const reauthSpy = vi.spyOn(fixture.client, 'reauthorizeItem');

        await expect(fixture.connectionsApplication.reauthorize(overdueNoHistory.id)).rejects.toMatchObject({
            code: 'connections.item_not_found',
            status: 422
        });
        expect(reauthSpy).not.toHaveBeenCalled();
        expect(getItemSpy).toHaveBeenCalledTimes(2);
        expect(fixture.mockDriver.deletedItemIds()).toContain(ITEM_NUBANK.toLowerCase());
        expect(fixture.connections.rows.find((row) => row.id === overdueNoHistory.id)).toMatchObject({
            status: 'expired',
            statusReason: 'authorization_expired',
            deletedAt: null
        });

        const fresh = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        expect((await fixture.connectionsApplication.overview()).connections.map((entry) => entry.id)).toEqual([fresh.connection.id]);

        const alreadyExpiredMissingItem: string = '00000000-0000-4000-8000-00000000a444';
        const alreadyExpiredNoHistory = fixture.seedConnection({
            externalItemId: alreadyExpiredMissingItem,
            connectorId: 202,
            status: 'expired',
            statusReason: 'authorization_expired',
            lastSuccessAt: null
        });
        await fixture.mockDriver.deleteItem({ headerValue: () => 'k' } as never, alreadyExpiredMissingItem);
        await expect(fixture.connectionsApplication.reauthorize(alreadyExpiredNoHistory.id)).rejects.toMatchObject({
            code: 'connections.item_not_found',
            status: 422
        });
        expect(fixture.connections.rows.find((row) => row.id === alreadyExpiredNoHistory.id)).toMatchObject({
            status: 'expired',
            statusReason: 'authorization_expired'
        });

        const overdueWithHistory = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 201,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt,
            lastSuccessAt: new Date('2026-10-10T10:00:00.000Z')
        });
        fixture.mockDriver.registerItem({
            id: ITEM_ITAU,
            clientUserId: overdueWithHistory.id,
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS',
            reauthorizeUrl: 'https://bank.example/reauth-with-history'
        });
        const renewedWithHistory = await fixture.connectionsApplication.reauthorize(overdueWithHistory.id);
        expect(renewedWithHistory.authorizationUrl).toBe('https://bank.example/reauth-with-history');
        expect(renewedWithHistory.connection.status).toBe('awaiting_authorization');
        expect(fixture.mockDriver.deletedItemIds()).not.toContain(ITEM_ITAU.toLowerCase());

        const expiredWithHistoryMissingItem: string = '00000000-0000-4000-8000-00000000a445';
        const expiredWithHistory = fixture.seedConnection({
            externalItemId: expiredWithHistoryMissingItem,
            connectorId: 203,
            status: 'expired',
            statusReason: 'authorization_expired',
            lastSuccessAt: new Date('2026-10-10T10:00:00.000Z')
        });
        await fixture.mockDriver.deleteItem({ headerValue: () => 'k' } as never, expiredWithHistoryMissingItem);
        await expect(fixture.connectionsApplication.reauthorize(expiredWithHistory.id)).rejects.toMatchObject({
            code: 'connections.item_not_found',
            status: 422
        });
        expect(fixture.connections.rows.find((row) => row.id === expiredWithHistory.id)).toMatchObject({
            status: 'revoked',
            statusReason: 'item_not_found'
        });
    });
});
