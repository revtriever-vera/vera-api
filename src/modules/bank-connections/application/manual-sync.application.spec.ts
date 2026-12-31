import { describe, expect, it, vi } from 'vitest';
import { ITEM_ITAU, ITEM_LOGIN_ERROR, ITEM_NUBANK } from '../../../../test/support/bank-connections-fakes';
import { buildSyncFixture, connectionOf, SyncFixture } from '../../../../test/support/bank-sync-fakes';

function seeded(overrides: Parameters<typeof buildSyncFixture>[1] = {}): SyncFixture {
    const fixture: SyncFixture = buildSyncFixture({}, overrides);
    fixture.seedConnection({ externalItemId: ITEM_NUBANK, status: 'active' });
    fixture.seedConnection({ externalItemId: ITEM_ITAU, status: 'active' });
    fixture.seedConnection({ externalItemId: ITEM_LOGIN_ERROR, status: 'needs_attention', statusReason: 'login_error' });
    return fixture;
}

describe('ManualSyncApplication', () => {
    it('enfileira a sincronização manual da conexão com jobId neutro por janela de 10 minutos', async () => {
        const fixture: SyncFixture = seeded();
        const id: string = connectionOf(fixture).id;

        expect(await fixture.manualApplication.syncOne(id)).toEqual({ queued: true });

        expect(fixture.publisher.published).toHaveLength(1);
        expect(fixture.publisher.published[0]?.payload).toMatchObject({ connectionId: id, trigger: 'manual' });
        expect(fixture.publisher.published[0]?.options).toMatchObject({ replaceExisting: true, attempts: 5 });
        expect(fixture.publisher.published[0]?.options?.jobId).toMatch(new RegExp(`^bank-sync-${id}-manual-\\d{12}$`));
    });

    it('em off responde 503 connections.provider_disabled para syncOne e syncAll', async () => {
        const fixture: SyncFixture = seeded({ MALVO_DRIVER: 'off' });

        await expect(fixture.manualApplication.syncOne(connectionOf(fixture).id)).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });
        await expect(fixture.manualApplication.syncAll()).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });
        expect(fixture.publisher.published).toHaveLength(0);
    });

    it('conexão de outra company, inexistente ou antiga da Pluggy dá connection_not_found', async () => {
        const fixture: SyncFixture = seeded();
        const legacy = fixture.connections.seed({ provider: 'pluggy', externalItemId: ITEM_NUBANK });

        await expect(fixture.manualApplication.syncOne(crypto.randomUUID())).rejects.toMatchObject({
            code: 'connections.connection_not_found',
            status: 404
        });
        await expect(fixture.manualApplication.syncOne(legacy.id)).rejects.toMatchObject({
            code: 'connections.connection_not_found',
            status: 404
        });
    });

    it('com execução running iniciada há menos de 15 minutos devolve sync_in_progress', async () => {
        const fixture: SyncFixture = seeded();
        const id: string = connectionOf(fixture).id;
        await fixture.runs.begin(id, 'daily');

        await expect(fixture.manualApplication.syncOne(id)).rejects.toMatchObject({ code: 'connections.sync_in_progress', status: 409 });
        expect(fixture.publisher.published).toHaveLength(0);
    });

    it('execução running com mais de 15 minutos não bloqueia', async () => {
        const fixture: SyncFixture = seeded();
        const id: string = connectionOf(fixture).id;
        const run = await fixture.runs.begin(id, 'daily');
        fixture.runs.rows = fixture.runs.rows.map((row) =>
            row.id === run.id ? { ...row, startedAt: new Date(Date.now() - 20 * 60_000) } : row
        );

        expect(await fixture.manualApplication.syncOne(id)).toEqual({ queued: true });
    });

    it('conexão revogada ou pausada exige reautorizar: item_not_found', async () => {
        const fixture: SyncFixture = seeded();
        const first: string = connectionOf(fixture, 0).id;
        const second: string = connectionOf(fixture, 1).id;
        fixture.connections.setStatus(first, 'revoked');
        fixture.connections.setStatus(second, 'paused');

        await expect(fixture.manualApplication.syncOne(first)).rejects.toMatchObject({ code: 'connections.item_not_found', status: 422 });
        await expect(fixture.manualApplication.syncOne(second)).rejects.toMatchObject({ code: 'connections.item_not_found', status: 422 });
    });

    it('sincronizar tudo enfileira só conexões da Malvo sincronizáveis que não estão rodando', async () => {
        const fixture: SyncFixture = seeded();
        fixture.connections.seed({ provider: 'pluggy', externalItemId: 'legacy-item', status: 'active' });
        fixture.connections.setStatus(connectionOf(fixture, 1).id, 'revoked');
        await fixture.runs.begin(connectionOf(fixture, 2).id, 'daily');

        const result = await fixture.manualApplication.syncAll();

        expect(result).toEqual({ queued: 1 });
        expect(fixture.publisher.published.map((entry) => (entry.payload as { connectionId: string }).connectionId)).toEqual([
            connectionOf(fixture, 0).id
        ]);
    });

    it('falha ao publicar sobe como 503 e a contagem reflete o que foi publicado', async () => {
        const fixture: SyncFixture = seeded();
        const publish = vi.spyOn(fixture.publisher, 'publish').mockRejectedValue(new Error('redis fora'));

        await expect(fixture.manualApplication.syncOne(connectionOf(fixture).id)).rejects.toMatchObject({
            code: 'connections.sync_unavailable',
            status: 503
        });
        await expect(fixture.manualApplication.syncAll()).rejects.toMatchObject({ code: 'connections.sync_unavailable' });

        publish.mockRestore();
        const original = fixture.publisher.publish.bind(fixture.publisher);
        vi.spyOn(fixture.publisher, 'publish')
            .mockImplementationOnce(() => Promise.reject(new Error('redis fora')))
            .mockImplementation(original);
        expect(await fixture.manualApplication.syncAll()).toEqual({ queued: 2 });
    });

    it('sincronizar tudo sem conexões devolve zero', async () => {
        const fixture: SyncFixture = buildSyncFixture();

        expect(await fixture.manualApplication.syncAll()).toEqual({ queued: 0 });
    });
});
