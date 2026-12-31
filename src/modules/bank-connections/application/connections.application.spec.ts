import { describe, expect, it, vi } from 'vitest';
import { buildFixture, COMPANY_ID, Fixture, ITEM_ITAU, ITEM_NUBANK } from '../../../../test/support/bank-connections-fakes';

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

    it('desconecta uma conexão sem apagar o histórico e funciona em off', async () => {
        const fixture: Fixture = buildFixture({ config: { MALVO_DRIVER: 'off' } });
        const first = fixture.seedConnection({ externalItemId: ITEM_NUBANK, connectorName: 'Nubank' });
        const second = fixture.seedConnection({ externalItemId: ITEM_ITAU, connectorName: 'Itaú' });
        fixture.links.link(first.id, 'account-1');

        await fixture.connectionsApplication.disconnect(first.id, false);

        expect(fixture.connections.rows[0]).toMatchObject({ status: 'disconnected' });
        expect(fixture.connections.rows[1]).toMatchObject({ status: 'active' });
        expect(fixture.accountService.removeProviderAccounts).not.toHaveBeenCalled();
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
});
