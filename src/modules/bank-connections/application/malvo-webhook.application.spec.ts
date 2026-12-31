import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
    buildFixture,
    COMPANY_ID,
    Fixture,
    ITEM_ITAU,
    ITEM_NUBANK,
    WEBHOOK_SENTINEL
} from '../../../../test/support/bank-connections-fakes';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import { MalvoAuthRejectedError, MalvoNotFoundError, MalvoUnavailableError } from '../ports/malvo-client.errors';

function liveFixture(overrides: Parameters<typeof buildFixture>[0] = {}): Fixture {
    return buildFixture({
        ...overrides,
        config: { MALVO_DRIVER: 'live', MALVO_WEBHOOK_SECRET: WEBHOOK_SENTINEL, ...overrides.config }
    });
}

function signed(
    body: unknown,
    overrides: { secret?: string; at?: Date; extraV1?: string } = {}
): {
    raw: Buffer;
    signature: string;
} {
    const raw: Buffer = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
    const timestamp: number = Math.floor((overrides.at ?? new Date()).getTime() / 1000);
    const digest: string = createHmac('sha256', overrides.secret ?? WEBHOOK_SENTINEL)
        .update(`${String(timestamp)}.`)
        .update(raw)
        .digest('hex');
    const parts: string[] = [`t=${String(timestamp)}`];
    if (overrides.extraV1 !== undefined) {
        parts.push(`v1=${overrides.extraV1}`);
    }
    parts.push(`v1=${digest}`);
    return { raw, signature: parts.join(',') };
}

describe('MalvoWebhookApplication — recepção HTTP', () => {
    it.each(['mock', 'off'] as const)('responde 404 sem efeito quando MALVO_DRIVER=%s', async (driver) => {
        const fixture: Fixture = buildFixture({ config: { MALVO_DRIVER: driver } });
        const { raw, signature } = signed({ event: 'item/updated', eventId: 'evt-1', itemId: ITEM_NUBANK });

        await expect(fixture.webhookApplication.receive(raw, signature)).rejects.toMatchObject({
            code: 'connections.webhook_not_found',
            status: 404
        });
        await expect(fixture.webhookApplication.receive(undefined, null)).rejects.toMatchObject({
            code: 'connections.webhook_not_found',
            status: 404
        });
        expect(fixture.publisher.published).toHaveLength(0);
    });

    it('recusa assinatura ausente, errada, expirada ou corpo adulterado com 401 sem enfileirar nada', async () => {
        const fixture: Fixture = liveFixture();
        const body = { event: 'item/updated', eventId: 'evt-1', itemId: ITEM_NUBANK };
        const valid = signed(body);
        const stale = signed(body, { at: new Date(Date.now() - 301_000) });
        const wrongSecret = signed(body, { secret: 'whsec_errado' });

        await expect(fixture.webhookApplication.receive(valid.raw, null)).rejects.toMatchObject({
            code: 'connections.webhook_unauthorized',
            status: 401
        });
        await expect(fixture.webhookApplication.receive(valid.raw, wrongSecret.signature)).rejects.toMatchObject({
            code: 'connections.webhook_unauthorized',
            status: 401
        });
        await expect(fixture.webhookApplication.receive(valid.raw, stale.signature)).rejects.toMatchObject({
            code: 'connections.webhook_unauthorized',
            status: 401
        });
        await expect(
            fixture.webhookApplication.receive(Buffer.from('{"event":"item/deleted","eventId":"evt-1"}', 'utf8'), valid.signature)
        ).rejects.toMatchObject({
            code: 'connections.webhook_unauthorized',
            status: 401
        });
        await expect(fixture.webhookApplication.receive(undefined, null)).rejects.toMatchObject({
            code: 'connections.webhook_unauthorized',
            status: 401
        });
        expect(fixture.publisher.published).toHaveLength(0);
    });

    it('rejeita JSON inválido ou envelope sem event/eventId com 400 depois de validar a assinatura', async () => {
        const fixture: Fixture = liveFixture();
        const brokenJson = signed('{nao-json');
        const missingEvent = signed({ eventId: 'evt-1' });
        const emptyBody = signed('');

        await expect(fixture.webhookApplication.receive(brokenJson.raw, brokenJson.signature)).rejects.toMatchObject({
            code: 'connections.invalid_webhook_payload',
            status: 400
        });
        await expect(fixture.webhookApplication.receive(missingEvent.raw, missingEvent.signature)).rejects.toMatchObject({
            code: 'connections.invalid_webhook_payload',
            status: 400
        });
        await expect(fixture.webhookApplication.receive(undefined, emptyBody.signature)).rejects.toMatchObject({
            code: 'connections.invalid_webhook_payload',
            status: 400
        });
        expect(fixture.publisher.published).toHaveLength(0);
    });

    it.each([
        'item/login_succeeded',
        'item/waiting_user_input',
        'item/waiting_user_action',
        'transactions/created',
        'transactions/updated',
        'transactions/deleted',
        'connector/status_updated',
        'account_verification.completed',
        'account_alert.triggered'
    ])('aceita %s sem enfileirar nem alterar nada', async (event: string) => {
        const fixture: Fixture = liveFixture();
        const { raw, signature } = signed({ event, eventId: `evt-${event}` });

        await expect(fixture.webhookApplication.receive(raw, signature)).resolves.toBeUndefined();
        expect(fixture.publisher.published).toHaveLength(0);
    });

    it('aceita evento tratado sem itemId (como o vetor de teste da doc) sem enfileirar', async () => {
        const fixture: Fixture = liveFixture();
        const { raw, signature } = signed({ event: 'item/created', eventId: 'evt_1', link: 'https://a.test/?x=1&y=2' });

        await expect(fixture.webhookApplication.receive(raw, signature)).resolves.toBeUndefined();
        expect(fixture.publisher.published).toHaveLength(0);
    });

    it('enfileira item/created, item/updated, item/error e item/deleted com jobId por eventId antes de tocar na Malvo', async () => {
        const fixture: Fixture = liveFixture();
        const getItemSpy = vi.spyOn(fixture.client, 'getItem');

        for (const event of ['item/created', 'item/updated', 'item/error', 'item/deleted'] as const) {
            const eventId: string = `evt-${event.replace('/', '-')}`;
            const { raw, signature } = signed(
                { event, eventId, itemId: ITEM_NUBANK, clientUserId: 'ignorado-no-http' },
                { extraV1: '0'.repeat(64) }
            );
            await fixture.webhookApplication.receive(raw, signature);
        }

        expect(getItemSpy).not.toHaveBeenCalled();
        expect(fixture.publisher.published).toHaveLength(4);
        expect(fixture.publisher.published[0]).toMatchObject({
            queue: QUEUES.bankConnections,
            type: MESSAGE_TYPES.bankConnectionsWebhookReceived,
            payload: { event: 'item/created', eventId: 'evt-item-created', itemId: ITEM_NUBANK },
            options: { jobId: 'bank-webhook-evt-item-created', replaceExisting: false }
        });
        expect(JSON.stringify(fixture.publisher.published)).not.toContain('ignorado-no-http');
    });

    it('responde 503 quando a fila falha ao enfileirar o aviso para permitir reentrega da Malvo', async () => {
        const fixture: Fixture = liveFixture();
        vi.spyOn(fixture.publisher, 'publish').mockRejectedValueOnce(new Error('redis down'));
        const { raw, signature } = signed({ event: 'item/updated', eventId: 'evt-down', itemId: ITEM_NUBANK });

        await expect(fixture.webhookApplication.receive(raw, signature)).rejects.toMatchObject({
            code: 'connections.sync_unavailable',
            status: 503
        });
    });
});

describe('MalvoWebhookApplication — processamento na fila', () => {
    it('ignora payload inválido ou driver off sem chamar a Malvo', async () => {
        const active: Fixture = liveFixture();
        const spyActive = vi.spyOn(active.client, 'getItem');
        expect(await active.webhookApplication.process({ event: 'unknown' })).toEqual({ retryAfterSeconds: null, failure: null });
        expect(spyActive).not.toHaveBeenCalled();

        const off: Fixture = buildFixture({ config: { MALVO_DRIVER: 'off' } });
        const spyOff = vi.spyOn(off.client, 'getItem');
        expect(await off.webhookApplication.process({ event: 'item/updated', eventId: 'e1', itemId: ITEM_NUBANK })).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
        expect(spyOff).not.toHaveBeenCalled();
    });

    it('conclui conexão awaiting_authorization usando o mesmo caminho do /check em item/created e item/updated', async () => {
        const fixture: Fixture = liveFixture();
        const requestedAt: Date = new Date();
        const connection = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: requestedAt
        });
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: connection.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });

        const directive = await fixture.webhookApplication.process({
            event: 'item/created',
            eventId: 'evt-auth-1',
            itemId: ITEM_NUBANK
        });

        expect(directive).toEqual({ retryAfterSeconds: null, failure: null });
        expect(fixture.connections.rows[0]?.status).toBe('active');
        expect(fixture.publisher.published).toHaveLength(1);
        expect(fixture.publisher.published[0]).toMatchObject({
            type: MESSAGE_TYPES.bankConnectionsSyncRequested,
            payload: { connectionId: connection.id, companyId: COMPANY_ID, trigger: 'initial' },
            options: { jobId: `bank-sync-${connection.id}-initial-${String(requestedAt.getTime())}` }
        });
        expect(fixture.publisher.removed).toHaveLength(4);
    });

    it('adota Item de criação incerta (externalItemId nulo) pelo clientUserId da Malvo e conclui ou mantém aguardando', async () => {
        const fixture: Fixture = liveFixture();
        const awaitingReady = fixture.seedConnection({
            externalItemId: null,
            connectorId: 612,
            status: 'awaiting_authorization',
            authorizationRequestedAt: new Date()
        });
        const awaitingCreating = fixture.seedConnection({
            externalItemId: null,
            connectorId: 201,
            status: 'awaiting_authorization',
            authorizationRequestedAt: new Date()
        });
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: awaitingReady.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });
        fixture.mockDriver.registerItem({
            id: ITEM_ITAU,
            clientUserId: awaitingCreating.id,
            status: 'CREATING',
            executionStatus: 'CREATED'
        });

        await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-adopt-1', itemId: ITEM_NUBANK });
        await fixture.webhookApplication.process({ event: 'item/created', eventId: 'evt-adopt-2', itemId: ITEM_ITAU });

        expect(fixture.connections.rows.find((row) => row.id === awaitingReady.id)).toMatchObject({
            externalItemId: ITEM_NUBANK,
            status: 'active'
        });
        expect(fixture.connections.rows.find((row) => row.id === awaitingCreating.id)).toMatchObject({
            externalItemId: ITEM_ITAU,
            status: 'awaiting_authorization',
            providerStatus: 'CREATING'
        });
        expect(fixture.publisher.published).toHaveLength(1);
    });

    it('exclui Item órfão na Malvo quando a conexão sem Item já venceu, expirou pelo prazo ou foi removida', async () => {
        const fixture: Fixture = liveFixture();
        const expired = fixture.seedConnection({
            externalItemId: null,
            connectorId: 612,
            status: 'expired',
            statusReason: 'authorization_expired'
        });
        const overdue = fixture.seedConnection({
            externalItemId: null,
            connectorId: 201,
            status: 'awaiting_authorization',
            authorizationRequestedAt: new Date(Date.now() - 61 * 60_000)
        });
        const removed = fixture.seedConnection({
            externalItemId: null,
            connectorId: 202,
            status: 'awaiting_authorization'
        });
        await fixture.connectionDomain.disconnect(removed.id);

        const itemExpired: string = '00000000-0000-4000-8000-00000000e001';
        const itemOverdue: string = '00000000-0000-4000-8000-00000000e002';
        const itemRemoved: string = '00000000-0000-4000-8000-00000000e003';
        fixture.mockDriver.registerItem({ id: itemExpired, clientUserId: expired.id, status: 'UPDATED' });
        fixture.mockDriver.registerItem({ id: itemOverdue, clientUserId: overdue.id, status: 'UPDATED' });
        fixture.mockDriver.registerItem({ id: itemRemoved, clientUserId: removed.id, status: 'UPDATED' });

        await fixture.webhookApplication.process({ event: 'item/created', eventId: 'evt-o1', itemId: itemExpired });
        await fixture.webhookApplication.process({ event: 'item/created', eventId: 'evt-o2', itemId: itemOverdue });
        await fixture.webhookApplication.process({ event: 'item/created', eventId: 'evt-o3', itemId: itemRemoved });

        expect(fixture.mockDriver.deletedItemIds()).toEqual(expect.arrayContaining([itemExpired, itemOverdue, itemRemoved]));
        expect(fixture.connections.rows.find((row) => row.id === expired.id)?.externalItemId).toBeNull();
        expect(fixture.connections.rows.find((row) => row.id === overdue.id)).toMatchObject({
            status: 'expired',
            externalItemId: null
        });
        expect(fixture.publisher.published).toHaveLength(0);
    });

    it('nunca troca o Item de uma conexão que já tem outro Item gravado e ignora desconectada que já teve o Item', async () => {
        const fixture: Fixture = liveFixture();
        const bound = fixture.seedConnection({ externalItemId: ITEM_NUBANK, status: 'active' });
        const disconnectedWithItem = fixture.seedConnection({ externalItemId: '00000000-0000-4000-8000-00000000d001', status: 'active' });
        await fixture.connectionDomain.disconnect(disconnectedWithItem.id);

        fixture.mockDriver.registerItem({ id: ITEM_ITAU, clientUserId: bound.id, status: 'UPDATED' });
        fixture.mockDriver.registerItem({
            id: '00000000-0000-4000-8000-00000000d001',
            clientUserId: disconnectedWithItem.id,
            status: 'UPDATED'
        });

        await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-swap', itemId: ITEM_ITAU });
        await fixture.webhookApplication.process({
            event: 'item/updated',
            eventId: 'evt-disc',
            itemId: '00000000-0000-4000-8000-00000000d001'
        });

        expect(fixture.connections.rows.find((row) => row.id === bound.id)?.externalItemId).toBe(ITEM_NUBANK);
        expect(fixture.mockDriver.deletedItemIds()).toHaveLength(0);
        expect(fixture.publisher.published).toHaveLength(0);
    });

    it('pede sincronização com gatilho webhook e jobId por eventId para conexões ativas, sem descartar avisos da mesma hora', async () => {
        const fixture: Fixture = liveFixture();
        const active = fixture.seedConnection({ externalItemId: ITEM_NUBANK, status: 'active' });
        const paused = fixture.seedConnection({ externalItemId: ITEM_ITAU, status: 'paused' });
        fixture.mockDriver.registerItem({ id: ITEM_NUBANK, clientUserId: active.id, status: 'UPDATING' });
        fixture.mockDriver.registerItem({ id: ITEM_ITAU, clientUserId: paused.id, status: 'UPDATED' });

        await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-hour-1', itemId: ITEM_NUBANK });
        await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-hour-2', itemId: ITEM_NUBANK });
        await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-paused', itemId: ITEM_ITAU });

        expect(fixture.publisher.published).toHaveLength(2);
        expect(fixture.publisher.published[0]).toMatchObject({
            type: MESSAGE_TYPES.bankConnectionsSyncRequested,
            payload: { connectionId: active.id, companyId: COMPANY_ID, trigger: 'webhook' },
            options: { jobId: `bank-sync-${active.id}-webhook-evt-hour-1`, replaceExisting: false }
        });
        expect(fixture.publisher.published[1]?.options?.jobId).toBe(`bank-sync-${active.id}-webhook-evt-hour-2`);
    });

    it('atualiza o estado em item/error respeitando versão da autorização e ignora item em progresso ou não sincronizável', async () => {
        const fixture: Fixture = liveFixture();
        const t1: Date = new Date('2026-12-31T10:00:00.000Z');
        const active = fixture.seedConnection({ externalItemId: ITEM_NUBANK, status: 'active', authorizationRequestedAt: t1 });
        const awaiting = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t1
        });
        const revoked = fixture.seedConnection({ externalItemId: '00000000-0000-4000-8000-00000000a099', status: 'revoked' });

        fixture.mockDriver.registerItem({ id: ITEM_NUBANK, clientUserId: active.id, status: 'UPDATING' });
        await fixture.webhookApplication.process({ event: 'item/error', eventId: 'evt-err-prog', itemId: ITEM_NUBANK });
        expect(fixture.connections.rows.find((row) => row.id === active.id)?.status).toBe('active');

        fixture.mockDriver.registerItem({ id: ITEM_NUBANK, clientUserId: active.id, status: 'LOGIN_ERROR' });
        await fixture.webhookApplication.process({ event: 'item/error', eventId: 'evt-err-1', itemId: ITEM_NUBANK });
        expect(fixture.connections.rows.find((row) => row.id === active.id)).toMatchObject({
            status: 'needs_attention',
            statusReason: 'login_error',
            providerStatus: 'LOGIN_ERROR'
        });

        fixture.mockDriver.registerItem({ id: ITEM_ITAU, clientUserId: awaiting.id, status: 'OUTDATED' });
        await fixture.webhookApplication.process({ event: 'item/error', eventId: 'evt-err-2', itemId: ITEM_ITAU });
        expect(fixture.connections.rows.find((row) => row.id === awaiting.id)).toMatchObject({
            status: 'needs_attention',
            statusReason: 'outdated'
        });
        expect(fixture.publisher.removed).toHaveLength(4);

        fixture.mockDriver.registerItem({
            id: '00000000-0000-4000-8000-00000000a099',
            clientUserId: revoked.id,
            status: 'LOGIN_ERROR'
        });
        await fixture.webhookApplication.process({
            event: 'item/error',
            eventId: 'evt-err-rev',
            itemId: '00000000-0000-4000-8000-00000000a099'
        });
        expect(fixture.connections.rows.find((row) => row.id === revoked.id)?.status).toBe('revoked');

        const staleActive = fixture.seedConnection({
            externalItemId: '00000000-0000-4000-8000-00000000a077',
            status: 'active',
            authorizationRequestedAt: t1
        });
        fixture.mockDriver.registerItem({
            id: '00000000-0000-4000-8000-00000000a077',
            clientUserId: staleActive.id,
            status: 'LOGIN_ERROR'
        });
        vi.spyOn(fixture.connectionDomain, 'applyItemIfStatusMatches').mockResolvedValueOnce(null);
        await fixture.webhookApplication.process({
            event: 'item/error',
            eventId: 'evt-err-stale',
            itemId: '00000000-0000-4000-8000-00000000a077'
        });
        expect(fixture.connections.rows.find((row) => row.id === staleActive.id)?.status).toBe('active');
    });

    it('trata item/deleted pela releitura 404 na Malvo sem confiar no corpo, respeita versão e não revoga se Item ainda existir', async () => {
        const fixture: Fixture = liveFixture();
        const active = fixture.seedConnection({ externalItemId: ITEM_NUBANK, status: 'active' });
        const awaiting = fixture.seedConnection({ externalItemId: ITEM_ITAU, status: 'awaiting_authorization' });
        const alreadyRevoked = fixture.seedConnection({
            externalItemId: '00000000-0000-4000-8000-00000000a055',
            status: 'revoked',
            statusReason: 'item_owner_mismatch'
        });
        const stillLive = fixture.seedConnection({ externalItemId: '00000000-0000-4000-8000-00000000a066', status: 'active' });

        await fixture.mockDriver.deleteItem({ headerValue: () => 'k' } as never, ITEM_NUBANK);
        await fixture.mockDriver.deleteItem({ headerValue: () => 'k' } as never, ITEM_ITAU);
        fixture.mockDriver.registerItem({
            id: '00000000-0000-4000-8000-00000000a066',
            clientUserId: stillLive.id,
            status: 'UPDATED'
        });

        await fixture.webhookApplication.process({ event: 'item/deleted', eventId: 'evt-del-1', itemId: ITEM_NUBANK });
        await fixture.webhookApplication.process({ event: 'item/deleted', eventId: 'evt-del-2', itemId: ITEM_ITAU });
        await fixture.webhookApplication.process({
            event: 'item/deleted',
            eventId: 'evt-del-3',
            itemId: '00000000-0000-4000-8000-00000000a055'
        });
        await fixture.webhookApplication.process({
            event: 'item/deleted',
            eventId: 'evt-del-live',
            itemId: '00000000-0000-4000-8000-00000000a066'
        });
        await fixture.webhookApplication.process({
            event: 'item/deleted',
            eventId: 'evt-del-unknown',
            itemId: '00000000-0000-4000-8000-00000000ffff'
        });

        expect(fixture.connections.rows.find((row) => row.id === active.id)).toMatchObject({
            status: 'revoked',
            statusReason: 'item_not_found'
        });
        expect(fixture.connections.rows.find((row) => row.id === awaiting.id)).toMatchObject({
            status: 'revoked',
            statusReason: 'item_not_found'
        });
        expect(fixture.publisher.removed).toHaveLength(4);
        expect(fixture.connections.rows.find((row) => row.id === alreadyRevoked.id)).toMatchObject({
            status: 'revoked',
            statusReason: 'item_owner_mismatch'
        });
        expect(fixture.connections.rows.find((row) => row.id === stillLive.id)?.status).toBe('active');
    });

    it('ignora com log Item sem conexão correspondente, dono inválido ou conexão legada da Pluggy sem excluir na Malvo', async () => {
        const fixture: Fixture = liveFixture();
        const legacy = fixture.connections.seed({ provider: 'pluggy', externalItemId: ITEM_NUBANK, status: 'active' });
        const orphanId: string = '00000000-0000-4000-8000-00000000b001';
        const badOwnerId: string = '00000000-0000-4000-8000-00000000b002';
        const legacyItemId: string = '00000000-0000-4000-8000-00000000b003';
        fixture.mockDriver.registerItem({
            id: orphanId,
            clientUserId: '00000000-0000-4000-8000-000000009999',
            status: 'UPDATED'
        });
        fixture.mockDriver.registerItem({ id: badOwnerId, clientUserId: 'nao-e-uuid', status: 'UPDATED' });
        fixture.mockDriver.registerItem({ id: legacyItemId, clientUserId: legacy.id, status: 'UPDATED' });

        await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-unk-1', itemId: orphanId });
        await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-unk-2', itemId: badOwnerId });
        await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-unk-3', itemId: legacyItemId });

        expect(fixture.mockDriver.deletedItemIds()).toHaveLength(0);
        expect(fixture.publisher.published).toHaveLength(0);
        const reasons: unknown[] = fixture.logCalls.map((entry) => (entry as { meta?: { reason?: unknown } }).meta?.reason);
        expect(reasons).toEqual(expect.arrayContaining(['connection_not_found', 'invalid_owner', 'legacy_provider']));
    });

    it('propaga diretivas de retentativa em falhas da Malvo, na fila de sync e na exclusão de órfão, e recupera corrida de adoção', async () => {
        const fixture: Fixture = liveFixture();
        const active = fixture.seedConnection({ externalItemId: ITEM_NUBANK, status: 'active' });
        fixture.mockDriver.registerItem({ id: ITEM_NUBANK, clientUserId: active.id, status: 'UPDATED' });

        vi.spyOn(fixture.client, 'getItem').mockRejectedValueOnce(new MalvoUnavailableError('rate_limited', 429, 45));
        expect(await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-429', itemId: ITEM_NUBANK })).toMatchObject({
            retryAfterSeconds: 45
        });

        vi.spyOn(fixture.client, 'getItem')
            .mockRejectedValueOnce(new MalvoAuthRejectedError())
            .mockRejectedValueOnce(new MalvoAuthRejectedError());
        expect(await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-401', itemId: ITEM_NUBANK })).toMatchObject({
            retryAfterSeconds: null,
            failure: expect.any(MalvoAuthRejectedError)
        });

        vi.spyOn(fixture.publisher, 'publish').mockRejectedValueOnce(new Error('redis down'));
        expect(
            await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-qfail', itemId: ITEM_NUBANK })
        ).toMatchObject({ retryAfterSeconds: null, failure: expect.objectContaining({ code: 'connections.sync_unavailable' }) });

        const expired = fixture.seedConnection({ externalItemId: null, status: 'expired' });
        const orphanItem: string = '00000000-0000-4000-8000-00000000e099';
        fixture.mockDriver.registerItem({ id: orphanItem, clientUserId: expired.id, status: 'UPDATED' });
        vi.spyOn(fixture.client, 'deleteItem').mockRejectedValueOnce(new MalvoUnavailableError('server_error', 503, 15));
        expect(
            await fixture.webhookApplication.process({ event: 'item/created', eventId: 'evt-del-503', itemId: orphanItem })
        ).toMatchObject({ retryAfterSeconds: 15 });

        vi.spyOn(fixture.client, 'deleteItem').mockRejectedValueOnce(new MalvoNotFoundError());
        expect(await fixture.webhookApplication.process({ event: 'item/created', eventId: 'evt-del-404', itemId: orphanItem })).toEqual({
            retryAfterSeconds: null,
            failure: null
        });

        const raceConn = fixture.seedConnection({ externalItemId: null, status: 'awaiting_authorization' });
        const raceItem: string = '00000000-0000-4000-8000-00000000e088';
        fixture.mockDriver.registerItem({ id: raceItem, clientUserId: raceConn.id, status: 'UPDATED', executionStatus: 'SUCCESS' });
        const originalAdopt = fixture.connectionDomain.adoptItemIfAwaiting.bind(fixture.connectionDomain);
        vi.spyOn(fixture.connectionDomain, 'adoptItemIfAwaiting').mockImplementationOnce(async (id, item, current) => {
            await fixture.connectionDomain.bindItem(id, item, current);
            return originalAdopt(id, item, current);
        });
        await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-race', itemId: raceItem });
        expect(fixture.connections.rows.find((row) => row.id === raceConn.id)).toMatchObject({
            externalItemId: raceItem,
            status: 'active'
        });
    });

    it('cobre ramos de corrida na adoção, fila de sync inicial, dono divergente antes da exclusão de órfão e erro inesperado', async () => {
        const fixture: Fixture = liveFixture();

        const awaitingForQueueFail = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: new Date()
        });
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: awaitingForQueueFail.id,
            status: 'UPDATED',
            executionStatus: 'SUCCESS'
        });
        vi.spyOn(fixture.publisher, 'publish').mockRejectedValueOnce(new Error('redis down'));
        expect(
            await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-init-qfail', itemId: ITEM_NUBANK })
        ).toMatchObject({ failure: expect.objectContaining({ code: 'connections.sync_unavailable' }) });

        const raceDeleted = fixture.seedConnection({ externalItemId: null, status: 'awaiting_authorization' });
        const raceDeletedItem: string = '00000000-0000-4000-8000-00000000f001';
        fixture.mockDriver.registerItem({ id: raceDeletedItem, clientUserId: raceDeleted.id, status: 'UPDATED' });
        vi.spyOn(fixture.connectionDomain, 'adoptItemIfAwaiting').mockImplementationOnce(async (id) => {
            await fixture.connectionDomain.disconnect(id);
            return null;
        });
        await fixture.webhookApplication.process({ event: 'item/created', eventId: 'evt-race-del', itemId: raceDeletedItem });
        expect(fixture.mockDriver.deletedItemIds()).toContain(raceDeletedItem);

        const raceOther = fixture.seedConnection({ externalItemId: null, status: 'awaiting_authorization' });
        const raceOtherItem: string = '00000000-0000-4000-8000-00000000f002';
        fixture.mockDriver.registerItem({ id: raceOtherItem, clientUserId: raceOther.id, status: 'UPDATED' });
        vi.spyOn(fixture.connectionDomain, 'adoptItemIfAwaiting').mockImplementationOnce(async (id, item, current) => {
            await fixture.connectionDomain.bindItem(id, { ...item, id: ITEM_ITAU }, current);
            return null;
        });
        await fixture.webhookApplication.process({ event: 'item/created', eventId: 'evt-race-other', itemId: raceOtherItem });
        expect(fixture.connections.rows.find((row) => row.id === raceOther.id)?.externalItemId).toBe(ITEM_ITAU);

        const raceStale = fixture.seedConnection({ externalItemId: null, status: 'awaiting_authorization' });
        const raceStaleItem: string = '00000000-0000-4000-8000-00000000f003';
        fixture.mockDriver.registerItem({ id: raceStaleItem, clientUserId: raceStale.id, status: 'UPDATED' });
        vi.spyOn(fixture.connectionDomain, 'adoptItemIfAwaiting').mockResolvedValueOnce(null);
        await fixture.webhookApplication.process({ event: 'item/created', eventId: 'evt-race-stale', itemId: raceStaleItem });
        expect(fixture.connections.rows.find((row) => row.id === raceStale.id)?.externalItemId).toBeNull();

        const unboundActive = fixture.seedConnection({ externalItemId: null, status: 'active' });
        const unboundActiveItem: string = '00000000-0000-4000-8000-00000000f004';
        fixture.mockDriver.registerItem({ id: unboundActiveItem, clientUserId: unboundActive.id, status: 'UPDATED' });
        await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-unbound-active', itemId: unboundActiveItem });
        expect(fixture.connections.rows.find((row) => row.id === unboundActive.id)?.externalItemId).toBeNull();

        const expiredOwnerFlip = fixture.seedConnection({ externalItemId: null, status: 'expired' });
        const ownerFlipItem: string = '00000000-0000-4000-8000-00000000f005';
        fixture.mockDriver.registerItem({ id: ownerFlipItem, clientUserId: expiredOwnerFlip.id, status: 'UPDATED' });
        const originalGet = fixture.client.getItem.bind(fixture.client);
        const deleteSpy = vi.spyOn(fixture.client, 'deleteItem');
        vi.spyOn(fixture.client, 'getItem')
            .mockImplementationOnce(async (session, id) => originalGet(session, id))
            .mockResolvedValueOnce({
                id: ownerFlipItem,
                clientUserId: '00000000-0000-4000-8000-000000009998',
                status: 'UPDATED',
                executionStatus: 'SUCCESS',
                connectorName: 'Nubank',
                institutionLogoUrl: null,
                lastUpdatedAt: null,
                consentExpiresAt: null
            });
        await fixture.webhookApplication.process({ event: 'item/created', eventId: 'evt-owner-flip', itemId: ownerFlipItem });
        expect(deleteSpy).not.toHaveBeenCalledWith(expect.anything(), ownerFlipItem);

        const unexpected: Error = new Error('boom');
        vi.spyOn(fixture.client, 'getItem').mockRejectedValueOnce(unexpected);
        expect(await fixture.webhookApplication.process({ event: 'item/updated', eventId: 'evt-boom', itemId: ITEM_NUBANK })).toEqual({
            retryAfterSeconds: null,
            failure: unexpected
        });

        const staleDelete = fixture.seedConnection({ externalItemId: '00000000-0000-4000-8000-00000000f006', status: 'active' });
        vi.spyOn(fixture.connectionDomain, 'revoke').mockResolvedValueOnce(null);
        await fixture.webhookApplication.process({
            event: 'item/deleted',
            eventId: 'evt-del-stale',
            itemId: '00000000-0000-4000-8000-00000000f006'
        });
        expect(fixture.connections.rows.find((row) => row.id === staleDelete.id)?.status).toBe('active');
    });
});
