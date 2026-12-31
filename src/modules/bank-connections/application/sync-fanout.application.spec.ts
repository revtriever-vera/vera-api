import { describe, expect, it } from 'vitest';
import { COMPANY_ID, ITEM_ITAU, ITEM_LOGIN_ERROR, ITEM_NUBANK } from '../../../../test/support/bank-connections-fakes';
import { buildSyncFixture, connectionOf, SyncFixture } from '../../../../test/support/bank-sync-fakes';

function seeded(overrides: Parameters<typeof buildSyncFixture>[1] = {}): SyncFixture {
    const fixture: SyncFixture = buildSyncFixture({}, overrides);
    fixture.seedConnection({ externalItemId: ITEM_NUBANK, status: 'active' });
    fixture.seedConnection({ externalItemId: ITEM_ITAU, status: 'active' });
    fixture.seedConnection({ externalItemId: ITEM_LOGIN_ERROR, status: 'needs_attention', statusReason: 'login_error' });
    return fixture;
}

describe('SyncFanoutApplication', () => {
    it('publica um job por conexão Malvo sincronizável, ignorando legadas da Pluggy, com atraso crescente', async () => {
        const fixture: SyncFixture = seeded();
        fixture.connections.seed({ provider: 'pluggy', externalItemId: 'legacy-1', status: 'active' });
        fixture.connections.setStatus(connectionOf(fixture, 1).id, 'revoked');

        const queued: number = await fixture.fanoutApplication.handleTick();

        expect(queued).toBe(2);
        expect(fixture.publisher.published.map((entry) => entry.payload)).toEqual([
            { connectionId: connectionOf(fixture, 0).id, companyId: COMPANY_ID, trigger: 'daily' },
            { connectionId: connectionOf(fixture, 2).id, companyId: COMPANY_ID, trigger: 'daily' }
        ]);
        expect(fixture.publisher.published.map((entry) => entry.options?.delayMs)).toEqual([0, 2000]);
        expect(fixture.publisher.published.every((entry) => entry.queue === 'vera-bank-connections')).toBe(true);
        expect(fixture.publisher.published[0]?.options).toMatchObject({ attempts: 5, backoffDelayMs: 60_000 });
    });

    it('em off não publica nada mas ainda atualiza o gauge', async () => {
        const fixture: SyncFixture = seeded({ MALVO_DRIVER: 'off' });

        expect(await fixture.fanoutApplication.handleTick()).toBe(0);
        expect(fixture.publisher.published).toHaveLength(0);
        expect(fixture.metricEntries.some((entry) => (entry as unknown[])[0] === 'vera_bank_connections')).toBe(true);
    });

    it('não publica conexão pausada, revogada nem desconectada', async () => {
        const fixture: SyncFixture = seeded();
        fixture.connections.setStatus(connectionOf(fixture, 0).id, 'paused');
        fixture.connections.setStatus(connectionOf(fixture, 1).id, 'revoked');
        await fixture.connectionsApplication.disconnect(connectionOf(fixture, 2).id, false);

        expect(await fixture.fanoutApplication.handleTick()).toBe(0);
        expect(fixture.publisher.published).toHaveLength(0);
    });

    it('usa o mesmo jobId no mesmo dia e respeita o espaçamento configurado', async () => {
        const fixture: SyncFixture = buildSyncFixture({}, { MALVO_SYNC_SPACING_MS: 500 });
        fixture.seedConnection({ externalItemId: ITEM_NUBANK });
        fixture.seedConnection({ externalItemId: ITEM_ITAU });

        await fixture.fanoutApplication.handleTick();
        await fixture.fanoutApplication.handleTick();

        const ids = fixture.publisher.published.map((entry) => entry.options?.jobId);
        expect(ids[0]).toBe(ids[2]);
        expect(ids[1]).toBe(ids[3]);
        expect(ids[0]).not.toBe(ids[1]);
        expect(ids[0]).toMatch(/^bank-sync-[0-9a-f-]+-daily-\d{8}$/);
        expect(ids.every((id) => !(id ?? '').includes(':'))).toBe(true);
        expect(fixture.publisher.published[1]?.options?.delayMs).toBe(500);
    });

    it('atualiza o gauge vera_bank_connections por status, contando só conexões da Malvo', async () => {
        const fixture: SyncFixture = seeded();
        fixture.connections.seed({ provider: 'pluggy', externalItemId: 'legacy-1', status: 'active' });
        fixture.connections.setStatus(connectionOf(fixture, 0).id, 'paused');

        await fixture.fanoutApplication.handleTick();

        const gauges = new Map(
            fixture.metricEntries
                .map((entry) => entry as [string, number, { status: string }])
                .filter((entry) => entry[0] === 'vera_bank_connections')
                .map((entry) => [entry[2].status, entry[1]])
        );
        expect(gauges.get('active')).toBe(1);
        expect(gauges.get('needs_attention')).toBe(1);
        expect(gauges.get('paused')).toBe(1);
        expect(gauges.get('revoked')).toBe(0);
    });

    it('registra quantas conexões foram enfileiradas sem listar ids', async () => {
        const fixture: SyncFixture = seeded();

        await fixture.fanoutApplication.handleTick();

        expect(fixture.logEntries).toContainEqual(
            expect.objectContaining({ identifier: 'bank-connections-sync-fanout', meta: { connections: 3 } })
        );
    });

    it('vence direto só tentativa sem Item após 24h e agenda verificação final para tentativa com Item antes de atualizar o gauge', async () => {
        const fixture: SyncFixture = buildSyncFixture();
        const staleAt: Date = new Date(Date.now() - 25 * 60 * 60_000);
        const recentOverdueAt: Date = new Date(Date.now() - 2 * 60 * 60_000);
        const staleWithoutItem = fixture.seedConnection({
            externalItemId: null,
            connectorId: 612,
            status: 'awaiting_authorization',
            authorizationRequestedAt: staleAt
        });
        const staleWithItem = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 202,
            status: 'awaiting_authorization',
            authorizationRequestedAt: staleAt
        });
        const recentOverdue = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: 201,
            status: 'awaiting_authorization',
            authorizationRequestedAt: recentOverdueAt
        });

        await fixture.fanoutApplication.handleTick();

        expect(fixture.connections.rows.find((row) => row.id === staleWithoutItem.id)).toMatchObject({
            status: 'expired',
            statusReason: 'authorization_expired'
        });
        expect(fixture.connections.rows.find((row) => row.id === staleWithItem.id)?.status).toBe('awaiting_authorization');
        expect(fixture.connections.rows.find((row) => row.id === recentOverdue.id)?.status).toBe('awaiting_authorization');
        expect(
            fixture.publisher.published
                .filter((entry) => entry.type === 'bank-connections.authorization-check.requested')
                .map((entry) => ({ payload: entry.payload, delayMs: entry.options?.delayMs }))
        ).toEqual([
            {
                payload: {
                    connectionId: staleWithItem.id,
                    companyId: COMPANY_ID,
                    authorizationRequestedAt: staleAt.toISOString(),
                    stepMinutes: 60,
                    final: true
                },
                delayMs: 0
            }
        ]);
        const gauges = new Map(
            fixture.metricEntries
                .map((entry) => entry as [string, number, { status: string }])
                .filter((entry) => entry[0] === 'vera_bank_connections')
                .map((entry) => [entry[2].status, entry[1]])
        );
        expect(gauges.get('expired')).toBe(1);
        expect(gauges.get('awaiting_authorization')).toBe(2);
    });

    it('na rotina diária grava pendência para vencidas sem histórico, preserva com histórico e retoma pendências gravadas', async () => {
        const fixture: SyncFixture = buildSyncFixture();
        const staleAt: Date = new Date(Date.now() - 25 * 60 * 60_000);
        const staleNoHistory = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: 612,
            status: 'awaiting_authorization',
            authorizationRequestedAt: staleAt
        });
        const staleWithAccount = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 201,
            status: 'awaiting_authorization',
            authorizationRequestedAt: staleAt
        });
        fixture.links.link(staleWithAccount.id, 'acc-hist');
        const staleWithSuccess = fixture.seedConnection({
            externalItemId: ITEM_LOGIN_ERROR,
            connectorId: 202,
            status: 'awaiting_authorization',
            authorizationRequestedAt: staleAt,
            lastSuccessAt: new Date('2026-10-10T10:00:00.000Z')
        });
        const preExisting = await fixture.pendingDeletionDomain.record({
            connectionId: crypto.randomUUID(),
            externalItemId: '00000000-0000-4000-8000-00000000e555',
            reason: 'account_deleted',
            expectedAuthorizationRequestedAt: null
        });

        await fixture.fanoutApplication.handleTick();

        expect(fixture.pendingDeletions.rows.map((row) => row.connectionId)).toEqual([preExisting.connectionId, staleNoHistory.id]);
        expect(fixture.pendingDeletions.rows.some((row) => row.connectionId === staleWithAccount.id)).toBe(false);
        expect(fixture.pendingDeletions.rows.some((row) => row.connectionId === staleWithSuccess.id)).toBe(false);
        const deletionJobs = fixture.publisher.published.filter((entry) => entry.type === 'bank-connections.item-deletion.requested');
        expect(deletionJobs).toHaveLength(2);
        expect(deletionJobs.every((entry) => entry.options?.retryFailed === true)).toBe(true);
    });
});
