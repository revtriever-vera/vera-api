import { describe, expect, it } from 'vitest';
import { buildFixture, Fixture, ITEM_ITAU, ITEM_NUBANK } from '../../../../test/support/bank-connections-fakes';
import { MalvoItem } from '../ports/malvo-client.port';

function itemOf(overrides: Partial<MalvoItem> = {}): MalvoItem {
    return {
        id: ITEM_NUBANK,
        clientUserId: 'connection-id',
        status: 'UPDATED',
        executionStatus: 'SUCCESS',
        connectorName: 'Nubank',
        institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
        lastUpdatedAt: new Date('2026-10-10T10:00:00.000Z'),
        consentExpiresAt: new Date('2027-01-10T10:00:00.000Z'),
        ...overrides
    };
}

describe('BankConnectionDomain', () => {
    it('desconectar devolve as contas vinculadas sem repetir e some das listas', async () => {
        const fixture: Fixture = buildFixture();
        const one = fixture.seedConnection({ externalItemId: ITEM_NUBANK });
        const two = fixture.seedConnection({ externalItemId: ITEM_ITAU });
        fixture.links.link(one.id, 'account-1');
        fixture.links.link(one.id, 'account-1');
        fixture.links.link(two.id, 'account-2');

        const disconnection = await fixture.connectionDomain.disconnect(one.id);

        expect(disconnection.accountIds).toEqual(['account-1']);
        expect(await fixture.connectionDomain.countAll()).toBe(1);
        expect((await fixture.connectionDomain.listDetails()).map((entry) => entry.links.length)).toEqual([1]);
    });

    it('desconectar o que não existe ou é legado da Pluggy lança connection_not_found', async () => {
        const fixture: Fixture = buildFixture();
        const legacy = fixture.connections.seed({ provider: 'pluggy', externalItemId: ITEM_NUBANK });

        await expect(fixture.connectionDomain.disconnect('nope')).rejects.toMatchObject({ code: 'connections.connection_not_found' });
        await expect(fixture.connectionDomain.disconnect(legacy.id)).rejects.toMatchObject({ code: 'connections.connection_not_found' });
        await expect(fixture.connectionDomain.require(legacy.id)).rejects.toMatchObject({ code: 'connections.connection_not_found' });
    });

    it('applyItem atualiza estado e preserva metadados anteriores quando o item omite', async () => {
        const fixture: Fixture = buildFixture();
        const consent: Date = new Date('2026-12-01T00:00:00.000Z');
        const connection = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorName: 'Nubank',
            institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
            consentExpiresAt: consent
        });

        const updated = await fixture.connectionDomain.applyItem(
            connection.id,
            itemOf({
                status: 'WAITING_USER_ACTION',
                connectorName: null,
                institutionLogoUrl: null,
                consentExpiresAt: null
            }),
            connection
        );

        expect(updated).toMatchObject({
            status: 'needs_attention',
            statusReason: 'waiting_user_action',
            providerStatus: 'WAITING_USER_ACTION',
            connectorName: 'Nubank',
            institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
            consentExpiresAt: consent
        });
    });

    it('revoke e revokeOwnerMismatch registram o motivo correto', async () => {
        const fixture: Fixture = buildFixture();
        const one = fixture.seedConnection({ externalItemId: ITEM_NUBANK });
        const two = fixture.seedConnection({ externalItemId: ITEM_ITAU });

        expect(await fixture.connectionDomain.revoke(one.id)).toMatchObject({ status: 'revoked', statusReason: 'item_not_found' });
        expect(await fixture.connectionDomain.revokeOwnerMismatch(two.id)).toMatchObject({
            status: 'revoked',
            statusReason: 'item_owner_mismatch'
        });
    });

    it('ignora conexões legadas da Pluggy nas listas, contagens e sincronizáveis', async () => {
        const fixture: Fixture = buildFixture();
        fixture.connections.seed({ provider: 'pluggy', externalItemId: ITEM_NUBANK, status: 'active' });
        const active = fixture.seedConnection({ externalItemId: ITEM_NUBANK, status: 'active' });
        const attention = fixture.seedConnection({ externalItemId: ITEM_ITAU, status: 'needs_attention' });
        fixture.seedConnection({ externalItemId: '00000000-0000-4000-8000-00000000a003', status: 'paused' });
        fixture.seedConnection({ externalItemId: '00000000-0000-4000-8000-00000000a004', status: 'revoked' });

        expect(await fixture.connectionDomain.countAll()).toBe(4);
        expect(await fixture.connectionDomain.countConnected()).toBe(2);
        expect((await fixture.connectionDomain.listDetails()).map((entry) => entry.connection.id)).toHaveLength(4);
        expect((await fixture.connectionDomain.listSyncable()).map((entry) => entry.id)).toEqual([active.id, attention.id]);
    });
});
