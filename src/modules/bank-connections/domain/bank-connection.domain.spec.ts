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

    it('applyItemIfStatusMatches atualiza só quando estado e versão coincidem e preserva metadados omitidos', async () => {
        const fixture: Fixture = buildFixture();
        const consent: Date = new Date('2026-12-01T00:00:00.000Z');
        const connection = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorName: 'Nubank',
            institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
            consentExpiresAt: consent
        });

        const updated = await fixture.connectionDomain.applyItemIfStatusMatches(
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
        expect(
            await fixture.connectionDomain.applyItemIfStatusMatches(connection.id, itemOf({ status: 'UPDATED' }), connection)
        ).toBeNull();

        const recovered = await fixture.connectionDomain.applyItemIfStatusMatches(connection.id, itemOf({ status: 'UPDATED' }), updated!);
        expect(recovered).toMatchObject({ status: 'active', statusReason: null, providerStatus: 'UPDATED' });

        await fixture.connectionDomain.revoke(connection.id, connection.authorizationRequestedAt);
        expect(
            await fixture.connectionDomain.applyItemIfStatusMatches(connection.id, itemOf({ status: 'UPDATED' }), recovered!)
        ).toBeNull();
        expect(await fixture.connectionDomain.find(connection.id)).toMatchObject({
            status: 'revoked',
            statusReason: 'item_not_found'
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

    it('prepareAwaiting bloqueia histórico e estado divergente e substitui tentativa sem histórico', async () => {
        const fixture: Fixture = buildFixture();
        const t1: Date = new Date('2026-12-31T10:00:00.000Z');
        const first = await fixture.connectionDomain.prepareAwaiting({
            id: crypto.randomUUID(),
            connectorId: 612,
            connectorName: 'Nubank',
            institutionLogoUrl: null,
            authorizationRequestedAt: t1
        });

        expect(first.replaced).toBeNull();
        expect(first.connection).toMatchObject({
            status: 'awaiting_authorization',
            externalItemId: null,
            connectorId: 612,
            authorizationRequestedAt: t1
        });
        await expect(
            fixture.connectionDomain.prepareAwaiting({
                id: crypto.randomUUID(),
                connectorId: 612,
                connectorName: 'Nubank',
                institutionLogoUrl: null,
                authorizationRequestedAt: new Date('2026-12-31T10:01:00.000Z')
            })
        ).rejects.toMatchObject({ code: 'connections.creation_in_progress', status: 409 });

        const bound = await fixture.connectionDomain.bindItem(first.connection.id, itemOf({ id: ITEM_NUBANK }), first.connection);

        fixture.links.link(first.connection.id, 'account-1');
        expect(await fixture.connectionDomain.hasHistory(first.connection)).toBe(true);
        await expect(
            fixture.connectionDomain.prepareAwaiting(
                {
                    id: crypto.randomUUID(),
                    connectorId: 612,
                    connectorName: 'Nubank',
                    institutionLogoUrl: null,
                    authorizationRequestedAt: new Date('2026-12-31T10:02:00.000Z')
                },
                bound
            )
        ).rejects.toMatchObject({ code: 'connections.creation_in_progress', status: 409 });

        await fixture.links.unlinkConnections([first.connection.id]);
        expect(await fixture.connectionDomain.hasHistory(first.connection)).toBe(false);
        await expect(
            fixture.connectionDomain.prepareAwaiting(
                {
                    id: crypto.randomUUID(),
                    connectorId: 612,
                    connectorName: 'Nubank',
                    institutionLogoUrl: null,
                    authorizationRequestedAt: new Date('2026-12-31T10:02:30.000Z')
                },
                { ...bound!, authorizationRequestedAt: new Date('2026-12-31T09:00:00.000Z') }
            )
        ).rejects.toMatchObject({ code: 'connections.creation_in_progress', status: 409 });

        const second = await fixture.connectionDomain.prepareAwaiting(
            {
                id: crypto.randomUUID(),
                connectorId: 612,
                connectorName: 'Nubank',
                institutionLogoUrl: null,
                authorizationRequestedAt: new Date('2026-12-31T10:03:00.000Z')
            },
            bound
        );

        expect(second.replaced?.id).toBe(first.connection.id);
        expect(second.replaced?.externalItemId).toBe(ITEM_NUBANK);
        expect(second.connection.id).not.toBe(first.connection.id);
        expect(await fixture.connectionDomain.find(first.connection.id)).toBeNull();
    });

    it('prepareAwaiting remove vencidas sem histórico do mesmo banco e empresa e preserva com histórico, outro banco e outra empresa', async () => {
        const fixture: Fixture = buildFixture();
        const otherCompanyId: string = '00000000-0000-4000-8000-0000000000c2';
        const expiredNoItem = fixture.seedConnection({
            externalItemId: null,
            connectorId: 612,
            status: 'expired',
            statusReason: 'authorization_expired',
            lastSuccessAt: null
        });
        const expiredWithItem = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: 612,
            status: 'expired',
            statusReason: 'authorization_expired',
            lastSuccessAt: null
        });
        const expiredWithSuccess = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 612,
            status: 'expired',
            statusReason: 'authorization_expired',
            lastSuccessAt: new Date('2026-10-10T10:00:00.000Z')
        });
        const expiredWithAccount = fixture.seedConnection({
            externalItemId: '00000000-0000-4000-8000-00000000a010',
            connectorId: 612,
            status: 'expired',
            statusReason: 'authorization_expired',
            lastSuccessAt: null
        });
        fixture.links.link(expiredWithAccount.id, 'account-1');
        const expiredOtherBank = fixture.seedConnection({
            externalItemId: null,
            connectorId: 201,
            status: 'expired',
            statusReason: 'authorization_expired',
            lastSuccessAt: null
        });
        const expiredOtherCompany = fixture.seedConnection({
            companyId: otherCompanyId,
            externalItemId: null,
            connectorId: 612,
            status: 'expired',
            statusReason: 'authorization_expired',
            lastSuccessAt: null
        });
        const expiredLegacy = fixture.connections.seed({
            provider: 'pluggy',
            externalItemId: '00000000-0000-4000-8000-00000000a011',
            connectorId: 612,
            status: 'expired',
            lastSuccessAt: null
        });

        const prepared = await fixture.connectionDomain.prepareAwaiting({
            id: crypto.randomUUID(),
            connectorId: 612,
            connectorName: 'Nubank',
            institutionLogoUrl: null,
            authorizationRequestedAt: new Date()
        });

        expect(fixture.connections.rows.find((row) => row.id === expiredNoItem.id)).toMatchObject({
            status: 'disconnected',
            statusReason: null,
            deletedAt: expect.any(Date)
        });
        expect(fixture.connections.rows.find((row) => row.id === expiredWithItem.id)).toMatchObject({
            status: 'disconnected',
            statusReason: null,
            externalItemId: ITEM_NUBANK,
            deletedAt: expect.any(Date)
        });
        expect(fixture.connections.rows.find((row) => row.id === expiredWithSuccess.id)).toMatchObject({
            status: 'expired',
            deletedAt: null
        });
        expect(fixture.connections.rows.find((row) => row.id === expiredWithAccount.id)).toMatchObject({
            status: 'expired',
            deletedAt: null
        });
        expect(fixture.connections.rows.find((row) => row.id === expiredOtherBank.id)).toMatchObject({
            status: 'expired',
            deletedAt: null
        });
        expect(fixture.connections.rows.find((row) => row.id === expiredOtherCompany.id)).toMatchObject({
            status: 'expired',
            deletedAt: null
        });
        expect(fixture.connections.rows.find((row) => row.id === expiredLegacy.id)).toMatchObject({
            status: 'expired',
            deletedAt: null
        });
        expect((await fixture.connectionDomain.listDetails()).map((entry) => entry.connection.id)).toEqual([
            expiredWithSuccess.id,
            expiredWithAccount.id,
            expiredOtherBank.id,
            prepared.connection.id
        ]);

        await fixture.connectionDomain.disconnect(prepared.connection.id);
        const onlyHistoryLeft = await fixture.connectionDomain.prepareAwaiting({
            id: crypto.randomUUID(),
            connectorId: 612,
            connectorName: 'Nubank',
            institutionLogoUrl: null,
            authorizationRequestedAt: new Date()
        });
        expect(fixture.connections.rows.find((row) => row.id === expiredWithAccount.id)).toMatchObject({
            status: 'expired',
            deletedAt: null
        });
        expect((await fixture.connectionDomain.listDetails()).map((entry) => entry.connection.id)).toEqual([
            expiredWithSuccess.id,
            expiredWithAccount.id,
            expiredOtherBank.id,
            onlyHistoryLeft.connection.id
        ]);
    });

    it('expireIfAwaiting, markReauthorizing e applyItemIfStatusMatches respeitam versão, revogação e o índice único', async () => {
        const fixture: Fixture = buildFixture();
        const t1: Date = new Date('2026-12-31T10:00:00.000Z');
        const t2: Date = new Date('2026-12-31T10:05:00.000Z');
        const t3: Date = new Date('2026-12-31T10:06:00.000Z');
        const awaiting = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: 612,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t1
        });
        const expired = await fixture.connectionDomain.expireIfAwaiting(awaiting.id, 'LOGIN_IN_PROGRESS', t1);

        expect(expired).toMatchObject({ status: 'expired', statusReason: 'authorization_expired', providerStatus: 'LOGIN_IN_PROGRESS' });
        expect(await fixture.connectionDomain.countConnected()).toBe(0);
        expect(await fixture.connectionDomain.listSyncable()).toEqual([]);

        fixture.connections.setStatus(awaiting.id, 'active');
        const renewed = await fixture.connectionDomain.markReauthorizing(
            awaiting.id,
            itemOf({ status: 'LOGIN_IN_PROGRESS' }),
            expired!,
            t2
        );
        expect(renewed).toMatchObject({
            status: 'awaiting_authorization',
            statusReason: null,
            providerStatus: 'LOGIN_IN_PROGRESS',
            authorizationRequestedAt: t2
        });
        expect(
            await fixture.connectionDomain.markReauthorizing(awaiting.id, itemOf({ status: 'LOGIN_IN_PROGRESS' }), expired!, t3)
        ).toBeNull();

        const staleApply = await fixture.connectionDomain.applyItemIfStatusMatches(
            awaiting.id,
            itemOf({ status: 'LOGIN_ERROR' }),
            expired!
        );
        expect(staleApply).toBeNull();
        expect((await fixture.connectionDomain.find(awaiting.id))?.status).toBe('awaiting_authorization');

        const revoked = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 201,
            status: 'revoked',
            authorizationRequestedAt: t1
        });
        expect(await fixture.connectionDomain.markReauthorizing(revoked.id, itemOf(), revoked, t2)).toBeNull();

        const other = fixture.seedConnection({ externalItemId: ITEM_ITAU, connectorId: 612, status: 'needs_attention' });
        await expect(fixture.connectionDomain.markReauthorizing(other.id, itemOf(), other, t2)).rejects.toMatchObject({
            code: 'connections.creation_in_progress',
            status: 409
        });
    });

    it('adoptItemIfAwaiting, expireIfAwaitingWithoutItem e buscas de webhook respeitam item existente, versão e remoção', async () => {
        const fixture: Fixture = buildFixture();
        const t1: Date = new Date('2026-12-31T10:00:00.000Z');
        const t2: Date = new Date('2026-12-31T10:05:00.000Z');
        const unbound = fixture.seedConnection({
            externalItemId: null,
            connectorId: 612,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t1
        });
        const secondUnbound = fixture.seedConnection({
            externalItemId: null,
            connectorId: 201,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t1
        });

        expect(
            await fixture.connectionDomain.adoptItemIfAwaiting(unbound.id, itemOf({ id: ITEM_NUBANK }), {
                ...unbound,
                authorizationRequestedAt: t2
            })
        ).toBeNull();
        const adopted = await fixture.connectionDomain.adoptItemIfAwaiting(unbound.id, itemOf({ id: ITEM_NUBANK }), unbound);
        expect(adopted).toMatchObject({ id: unbound.id, externalItemId: ITEM_NUBANK, status: 'awaiting_authorization' });
        expect(await fixture.connectionDomain.adoptItemIfAwaiting(unbound.id, itemOf({ id: ITEM_ITAU }), unbound)).toBeNull();
        expect(await fixture.connectionDomain.expireIfAwaitingWithoutItem(unbound.id, t1)).toBeNull();

        expect(await fixture.connectionDomain.expireIfAwaitingWithoutItem(secondUnbound.id, t2)).toBeNull();
        expect(await fixture.connectionDomain.expireIfAwaitingWithoutItem(secondUnbound.id, t1)).toMatchObject({
            status: 'expired',
            statusReason: 'authorization_expired',
            externalItemId: null
        });

        expect(await fixture.connectionDomain.findIdentitiesByExternalItemAcrossTenants(ITEM_NUBANK)).toEqual([
            { id: unbound.id, companyId: unbound.companyId, provider: 'malvo' }
        ]);
        const active = fixture.seedConnection({ externalItemId: ITEM_ITAU, status: 'active', authorizationRequestedAt: t1 });
        expect(
            await fixture.connectionDomain.applyItemIfStatusMatches(active.id, itemOf({ id: ITEM_ITAU, status: 'LOGIN_ERROR' }), {
                ...active,
                status: 'needs_attention'
            })
        ).toBeNull();
        expect(
            await fixture.connectionDomain.applyItemIfStatusMatches(active.id, itemOf({ id: ITEM_ITAU, status: 'LOGIN_ERROR' }), active)
        ).toMatchObject({ status: 'needs_attention', statusReason: 'login_error' });

        await fixture.connectionDomain.disconnect(secondUnbound.id);
        expect(await fixture.connectionDomain.find(secondUnbound.id)).toBeNull();
        expect(await fixture.connectionDomain.findIncludingDeleted(secondUnbound.id)).toMatchObject({
            id: secondUnbound.id,
            status: 'disconnected'
        });
        expect(await fixture.connectionDomain.findIdentityWithDeletedAcrossTenants(secondUnbound.id)).toEqual({
            id: secondUnbound.id,
            companyId: secondUnbound.companyId,
            provider: 'malvo'
        });
    });

    it('discardAwaiting descarta apenas tentativa sem Item e isExpiredWithoutHistory distingue vencidas com e sem histórico', async () => {
        const fixture: Fixture = buildFixture();
        const t1: Date = new Date('2026-12-31T10:00:00.000Z');
        const unbound = fixture.seedConnection({
            externalItemId: null,
            connectorId: 612,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t1
        });
        const bound = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: 201,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t1
        });

        expect(await fixture.connectionDomain.discardAwaiting(bound.id, t1)).toBeNull();
        expect(await fixture.connectionDomain.find(bound.id)).toMatchObject({
            id: bound.id,
            externalItemId: ITEM_NUBANK,
            status: 'awaiting_authorization'
        });
        expect(await fixture.connectionDomain.discardAwaiting(unbound.id, t1)).toMatchObject({
            id: unbound.id,
            status: 'disconnected'
        });
        expect(await fixture.connectionDomain.find(unbound.id)).toBeNull();

        const expiredNoHistory = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            status: 'expired',
            lastSuccessAt: null
        });
        const expiredWithSuccess = fixture.seedConnection({
            externalItemId: '00000000-0000-4000-8000-00000000a081',
            status: 'expired',
            lastSuccessAt: t1
        });
        const expiredWithAccount = fixture.seedConnection({
            externalItemId: '00000000-0000-4000-8000-00000000a082',
            status: 'expired',
            lastSuccessAt: null
        });
        fixture.links.link(expiredWithAccount.id, 'account-1');
        const activeNoHistory = fixture.seedConnection({
            externalItemId: '00000000-0000-4000-8000-00000000a083',
            status: 'active',
            lastSuccessAt: null
        });

        expect(await fixture.connectionDomain.isExpiredWithoutHistory(expiredNoHistory)).toBe(true);
        expect(await fixture.connectionDomain.isExpiredWithoutHistory(expiredWithSuccess)).toBe(false);
        expect(await fixture.connectionDomain.isExpiredWithoutHistory(expiredWithAccount)).toBe(false);
        expect(await fixture.connectionDomain.isExpiredWithoutHistory(activeNoHistory)).toBe(false);
    });

    it('hasAny considera apenas conexões não removidas do provedor novo em qualquer estado e ignora Pluggy', async () => {
        const empty: Fixture = buildFixture();
        expect(await empty.connectionDomain.hasAny()).toBe(false);

        empty.seedConnection({
            provider: 'malvo',
            externalItemId: '00000000-0000-4000-8000-00000000a090',
            status: 'disconnected'
        });
        empty.connections.rows = empty.connections.rows.map((row) => ({ ...row, deletedAt: new Date() }));
        expect(await empty.connectionDomain.hasAny()).toBe(false);

        const withLegacy: Fixture = buildFixture();
        withLegacy.seedConnection({
            provider: 'pluggy',
            externalItemId: '00000000-0000-4000-8000-00000000a091',
            status: 'active'
        });
        expect(await withLegacy.connectionDomain.hasAny()).toBe(false);

        const withExpired: Fixture = buildFixture();
        withExpired.seedConnection({
            provider: 'malvo',
            externalItemId: '00000000-0000-4000-8000-00000000a092',
            status: 'expired'
        });
        expect(await withExpired.connectionDomain.hasAny()).toBe(true);

        const withAwaiting: Fixture = buildFixture();
        withAwaiting.seedConnection({
            provider: 'malvo',
            externalItemId: null,
            status: 'awaiting_authorization'
        });
        expect(await withAwaiting.connectionDomain.hasAny()).toBe(true);
    });
});
