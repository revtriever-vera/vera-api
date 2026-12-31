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
import { MalvoAuthRejectedError, MalvoNotFoundError, MalvoRequestRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';

const VALID_CPF: string = '529.982.247-25';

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

    it('omite conexões antigas da Pluggy na listagem e funciona com o driver em off', async () => {
        const fixture: Fixture = buildFixture({ config: { MALVO_DRIVER: 'off' } });
        const malvo = fixture.seedConnection({ externalItemId: ITEM_NUBANK, connectorName: 'Nubank' });
        fixture.connections.seed({ provider: 'pluggy', externalItemId: ITEM_ITAU, connectorName: 'Itaú Legado' });

        const overview = await fixture.connectionsApplication.overview();

        expect(overview.credentials.configured).toBe(false);
        expect(overview.connections.map((entry) => entry.id)).toEqual([malvo.id]);
    });

    it('desconecta uma conexão sem apagar o histórico, cancela verificações agendadas e funciona em off', async () => {
        const fixture: Fixture = buildFixture({ config: { MALVO_DRIVER: 'off' } });
        const first = fixture.seedConnection({ externalItemId: ITEM_NUBANK, connectorName: 'Nubank' });
        const second = fixture.seedConnection({ externalItemId: ITEM_ITAU, connectorName: 'Itaú' });
        fixture.links.link(first.id, 'account-1');

        await fixture.connectionsApplication.disconnect(first.id, false);

        expect(fixture.connections.rows[0]).toMatchObject({ status: 'disconnected' });
        expect(fixture.connections.rows[1]).toMatchObject({ status: 'active' });
        expect(fixture.accountService.removeProviderAccounts).not.toHaveBeenCalled();
        expect(fixture.publisher.removed.map((entry) => entry.jobId)).toEqual([
            `bank-auth-check-${first.id}-2m`,
            `bank-auth-check-${first.id}-10m`,
            `bank-auth-check-${first.id}-30m`,
            `bank-auth-check-${first.id}-60m`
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

    it('inicia conexão em awaiting_authorization, passa clientUserId e oauthRedirectUri https e agenda 2, 10, 30 e 60 min', async () => {
        const fixture: Fixture = buildFixture({ config: { APP_URL: 'https://app.vera.example' } });
        fixture.mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING',
            authorizationUrl: 'https://bank.example/oauth/start?token=1'
        });
        const createSpy = vi.spyOn(fixture.client, 'createItem');

        const started = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);

        expect(started.authorizationUrl).toBe('https://bank.example/oauth/start?token=1');
        expect(started.connection.status).toBe('awaiting_authorization');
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

    it('omite oauthRedirectUri quando APP_URL não é https e aceita authorizationUrl nula', async () => {
        const fixture: Fixture = buildFixture({ config: { APP_URL: 'http://localhost:5173' } });
        const createSpy = vi.spyOn(fixture.client, 'createItem');

        const started = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);

        expect(started.authorizationUrl).toBeNull();
        expect(createSpy.mock.calls[0]?.[1].oauthRedirectUri).toBeNull();
    });

    it('rejeita CPF inválido, banco offline, banco desconhecido e resposta com clientUserId diferente', async () => {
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
    });

    it('pedido durante a criação dá 409 e pedido depois recomeça encerrando o Item anterior', async () => {
        const fixture: Fixture = buildFixture();
        const first = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        const firstItemId: string = fixture.connections.rows[0]?.externalItemId ?? '';

        const second = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        const secondItemId: string = fixture.connections.rows[1]?.externalItemId ?? '';

        expect(second.connection.id).not.toBe(first.connection.id);
        expect(secondItemId).not.toBe(firstItemId);
        expect(fixture.mockDriver.deletedItemIds()).toContain(firstItemId.toLowerCase());
        expect(fixture.connections.rows[0]).toMatchObject({ status: 'disconnected' });

        fixture.connections.seed({
            externalItemId: null,
            connectorId: 201,
            connectorName: 'Itaú',
            status: 'awaiting_authorization'
        });
        await expect(fixture.connectionsApplication.start(201, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.creation_in_progress',
            status: 409
        });
    });

    it('tempo esgotado na criação deixa a conexão aguardando com verificações agendadas; outros erros descartam', async () => {
        const fixture: Fixture = buildFixture();
        vi.spyOn(fixture.client, 'createItem').mockRejectedValueOnce(new MalvoUnavailableError('timeout', null, null));

        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.provider_unavailable',
            status: 503
        });
        expect(fixture.connections.rows[0]).toMatchObject({
            status: 'awaiting_authorization',
            externalItemId: null,
            deletedAt: null
        });
        expect(fixture.publisher.published).toHaveLength(4);

        const other: Fixture = buildFixture();
        const createSpy = vi
            .spyOn(other.client, 'createItem')
            .mockRejectedValueOnce(new MalvoRequestRejectedError(400))
            .mockRejectedValueOnce(new MalvoAuthRejectedError())
            .mockRejectedValueOnce(new MalvoAuthRejectedError())
            .mockRejectedValueOnce(new MalvoNotFoundError());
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
        expect(createSpy).toHaveBeenCalledTimes(4);
        expect(other.connections.rows.every((row) => row.status === 'disconnected' && row.deletedAt !== null)).toBe(true);
    });

    it('check sai de awaiting_authorization para active, enfileira sync inicial uma única vez e cancela verificações', async () => {
        const fixture: Fixture = buildFixture();
        fixture.mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const started = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF);
        const itemId: string = fixture.connections.rows[0]?.externalItemId ?? '';

        const stillWaiting = await fixture.connectionsApplication.check(started.connection.id);
        expect(stillWaiting.connection.status).toBe('awaiting_authorization');
        expect(fixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(0);

        fixture.mockDriver.registerItem({
            id: itemId,
            clientUserId: started.connection.id,
            status: 'UPDATING',
            executionStatus: 'ACCOUNTS_IN_PROGRESS'
        });
        const stillSyncing = await fixture.connectionsApplication.check(started.connection.id);
        expect(stillSyncing.connection.status).toBe('awaiting_authorization');
        expect(fixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(0);

        fixture.mockDriver.registerItem({
            id: itemId,
            clientUserId: started.connection.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });
        const active = await fixture.connectionsApplication.check(started.connection.id);
        const reloaded = await fixture.connectionsApplication.check(started.connection.id);

        expect(active.connection.status).toBe('active');
        expect(reloaded.connection.status).toBe('active');
        expect(fixture.publisher.published.filter((entry) => entry.type === MESSAGE_TYPES.bankConnectionsSyncRequested)).toHaveLength(1);
        expect(fixture.publisher.removed).toHaveLength(4);
    });

    it('verificação agendada trata falha, revogação, divergência de dono e expira após a última rodada (60 min)', async () => {
        const fixture: Fixture = buildFixture();
        const awaiting = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'awaiting_authorization'
        });
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: awaiting.id,
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });

        await fixture.connectionsApplication.handleScheduledCheck({
            connectionId: awaiting.id,
            companyId: COMPANY_ID,
            stepMinutes: 30,
            final: false
        });
        expect(fixture.connections.rows[0]?.status).toBe('awaiting_authorization');

        await fixture.connectionsApplication.handleScheduledCheck({
            connectionId: awaiting.id,
            companyId: COMPANY_ID,
            stepMinutes: 60,
            final: true
        });
        expect(fixture.connections.rows[0]).toMatchObject({ status: 'expired', statusReason: 'authorization_expired' });

        const loginErr = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 201,
            status: 'awaiting_authorization'
        });
        fixture.mockDriver.registerItem({
            id: ITEM_ITAU,
            clientUserId: loginErr.id,
            status: 'LOGIN_ERROR',
            executionStatus: 'LOGIN_ERROR'
        });
        await fixture.connectionsApplication.handleScheduledCheck({
            connectionId: loginErr.id,
            companyId: COMPANY_ID,
            stepMinutes: 2,
            final: false
        });
        expect(fixture.connections.rows[1]).toMatchObject({ status: 'needs_attention', statusReason: 'login_error' });

        const orphan = fixture.seedConnection({ externalItemId: null, connectorId: 202, status: 'awaiting_authorization' });
        await fixture.connectionsApplication.handleScheduledCheck({
            connectionId: orphan.id,
            companyId: COMPANY_ID,
            stepMinutes: 10,
            final: false
        });
        expect(fixture.connections.rows[2]?.status).toBe('awaiting_authorization');
        await fixture.connectionsApplication.handleScheduledCheck({
            connectionId: orphan.id,
            companyId: COMPANY_ID,
            stepMinutes: 60,
            final: true
        });
        expect(fixture.connections.rows[2]).toMatchObject({ status: 'expired', statusReason: 'authorization_expired' });
    });

    it('reauthorize renova sempre o mesmo Item sem chamar createItem e respeita dono e estado', async () => {
        const fixture: Fixture = buildFixture({ config: { APP_URL: 'https://app.vera.example' } });
        const expired = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'expired',
            statusReason: 'authorization_expired'
        });
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: expired.id,
            status: 'OUTDATED',
            reauthorizeUrl: 'https://bank.example/reauth?step=1',
            reauthorizeStatus: 'LOGIN_IN_PROGRESS'
        });
        const createSpy = vi.spyOn(fixture.client, 'createItem');
        const reauthSpy = vi.spyOn(fixture.client, 'reauthorizeItem');

        const renewed = await fixture.connectionsApplication.reauthorize(expired.id);

        expect(createSpy).not.toHaveBeenCalled();
        expect(reauthSpy).toHaveBeenCalledWith(
            expect.anything(),
            ITEM_NUBANK,
            `https://app.vera.example/bank-return?connection=${expired.id}`
        );
        expect(renewed.authorizationUrl).toBe('https://bank.example/reauth?step=1');
        expect(renewed.connection.status).toBe('awaiting_authorization');
        expect(fixture.connections.rows[0]?.externalItemId).toBe(ITEM_NUBANK);

        const revoked = fixture.seedConnection({ externalItemId: ITEM_ITAU, status: 'revoked' });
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
        const awaiting = fixture.seedConnection({ externalItemId: ITEM_NUBANK, status: 'awaiting_authorization' });

        expect(await fixture.connectionsApplication.handleScheduledCheck({ connectionId: 'bad' })).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
        expect(
            await fixture.connectionsApplication.handleScheduledCheck({
                connectionId: awaiting.id,
                companyId: crypto.randomUUID(),
                stepMinutes: 2,
                final: false
            })
        ).toEqual({ retryAfterSeconds: null, failure: null });

        const limited: MalvoUnavailableError = new MalvoUnavailableError('rate_limited', 429, 30);
        vi.spyOn(fixture.client, 'getItem').mockRejectedValueOnce(limited);
        expect(
            await fixture.connectionsApplication.handleScheduledCheck({
                connectionId: awaiting.id,
                companyId: COMPANY_ID,
                stepMinutes: 60,
                final: true
            })
        ).toEqual({ retryAfterSeconds: 30, failure: limited });
        expect(fixture.connections.rows[0]?.status).toBe('awaiting_authorization');

        const off: Fixture = buildFixture({ config: { MALVO_DRIVER: 'off' } });
        const offConn = off.seedConnection({ externalItemId: ITEM_NUBANK, status: 'awaiting_authorization' });
        expect(
            await off.connectionsApplication.handleScheduledCheck({
                connectionId: offConn.id,
                companyId: COMPANY_ID,
                stepMinutes: 2,
                final: false
            })
        ).toEqual({ retryAfterSeconds: null, failure: null });
        await expect(off.connectionsApplication.check(offConn.id)).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });
    });
});
