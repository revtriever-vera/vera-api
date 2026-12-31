import { describe, expect, it, vi } from 'vitest';
import {
    buildFixture,
    COMPANY_ID,
    Fixture,
    ITEM_ITAU,
    ITEM_MISSING,
    ITEM_NUBANK,
    WEBHOOK_SENTINEL
} from '../../../../test/support/bank-connections-fakes';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import { ACCOUNT_DELETION_ENQUEUE_DELAY_MS, PENDING_DELETION_BATCH } from '../domain/bank-connections.types';
import { MOCK_CONNECTOR_NUBANK } from '../drivers/mock-malvo-client.driver';
import { MalvoAuthRejectedError, MalvoNotFoundError, MalvoRequestRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { BANK_CONNECTIONS_ERASE_AREA } from './bank-connections-account.eraser';
import { itemDeletionJobId } from './malvo-item-deletion.service';

const VALID_CPF: string = '529.982.247-25';
const FOREIGN_OWNER: string = '00000000-0000-4000-8000-00000000dead';

function liveFixture(overrides: Parameters<typeof buildFixture>[0] = {}): Fixture {
    return buildFixture({
        ...overrides,
        config: { MALVO_DRIVER: 'live', MALVO_WEBHOOK_SECRET: WEBHOOK_SENTINEL, ...overrides.config }
    });
}

describe('MalvoItemDeletionService e fluxos de exclusão de Item', () => {
    it('desconectar confere clientUserId, exclui o Item na Malvo, encerra pendência e trata 404 (no GET ou DELETE) como encerrado', async () => {
        const fixture: Fixture = buildFixture();
        const owned = fixture.seedConnection({ externalItemId: ITEM_NUBANK });
        const goneOnGet = fixture.seedConnection({ externalItemId: ITEM_MISSING });
        const goneOnDelete = fixture.seedConnection({ externalItemId: ITEM_ITAU });
        const getSpy = vi.spyOn(fixture.client, 'getItem');
        const deleteSpy = vi.spyOn(fixture.client, 'deleteItem');

        await fixture.connectionsApplication.disconnect(owned.id, false);
        expect(getSpy).toHaveBeenCalledWith(expect.anything(), ITEM_NUBANK);
        expect(deleteSpy).toHaveBeenCalledWith(expect.anything(), ITEM_NUBANK);
        expect(fixture.mockDriver.deletedItemIds()).toContain(ITEM_NUBANK.toLowerCase());
        expect(fixture.pendingDeletions.rows).toHaveLength(0);

        deleteSpy.mockClear();
        await fixture.connectionsApplication.disconnect(goneOnGet.id, false);
        expect(deleteSpy).not.toHaveBeenCalled();
        expect(fixture.pendingDeletions.rows).toHaveLength(0);

        deleteSpy.mockRejectedValueOnce(new MalvoNotFoundError());
        await fixture.connectionsApplication.disconnect(goneOnDelete.id, false);
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        expect(fixture.publisher.published).toHaveLength(0);
    });

    it('dono diferente (clientUserId divergente, nulo ou id diferente) nunca chama DELETE, registra erro e encerra a pendência', async () => {
        const fixture: Fixture = buildFixture();
        const foreign = fixture.seedConnection({ externalItemId: ITEM_NUBANK }, FOREIGN_OWNER);
        const nullOwner = fixture.seedConnection({ externalItemId: ITEM_ITAU }, null);
        const deleteSpy = vi.spyOn(fixture.client, 'deleteItem');

        await fixture.connectionsApplication.disconnect(foreign.id, false);
        await fixture.connectionsApplication.disconnect(nullOwner.id, false);

        expect(deleteSpy).not.toHaveBeenCalled();
        expect(fixture.mockDriver.deletedItemIds()).toHaveLength(0);
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        const mismatchLogs = fixture.logCalls.filter(
            (entry) => (entry as { meta?: { reason?: string } }).meta?.reason === 'item_owner_mismatch'
        );
        expect(mismatchLogs).toHaveLength(2);
    });

    it('Malvo fora do ar não impede a desconexão, grava pendência, enfileira com espera e retry ou retomada conclui depois', async () => {
        const fixture: Fixture = liveFixture();
        const connection = fixture.seedConnection({ externalItemId: ITEM_NUBANK });
        const deleteSpy = vi
            .spyOn(fixture.client, 'deleteItem')
            .mockRejectedValueOnce(new MalvoUnavailableError('server_error', 503, null))
            .mockRejectedValueOnce(new MalvoUnavailableError('rate_limited', 429, 30))
            .mockRejectedValueOnce(new MalvoAuthRejectedError())
            .mockRejectedValueOnce(new MalvoAuthRejectedError())
            .mockRejectedValueOnce(new MalvoRequestRejectedError(422))
            .mockRejectedValueOnce(new Error('network reset'));

        await expect(fixture.connectionsApplication.disconnect(connection.id, false)).resolves.toBeUndefined();

        expect(fixture.connections.rows[0]?.status).toBe('disconnected');
        expect(fixture.pendingDeletions.rows).toHaveLength(1);
        const pending = fixture.pendingDeletions.rows[0]!;
        expect(pending).toMatchObject({
            connectionId: connection.id,
            externalItemId: ITEM_NUBANK,
            reason: 'disconnected',
            attempts: 1,
            lastFailureReason: 'provider_unavailable'
        });
        expect(fixture.publisher.published).toHaveLength(1);
        expect(fixture.publisher.published[0]).toMatchObject({
            queue: QUEUES.bankConnections,
            type: MESSAGE_TYPES.bankConnectionsItemDeletionRequested,
            payload: { pendingId: pending.id },
            options: {
                jobId: itemDeletionJobId(pending.id),
                delayMs: 60_000,
                attempts: 5,
                backoffDelayMs: 60_000,
                replaceExisting: false,
                retryFailed: true,
                ephemeral: true
            }
        });
        expect(fixture.publisher.published[0]?.options?.jobId).not.toContain(':');

        const rateLimited = await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pending.id }, false);
        expect(rateLimited.retryAfterSeconds).toBe(30);
        expect(fixture.pendingDeletions.rows[0]).toMatchObject({ attempts: 2, lastFailureReason: 'rate_limited' });

        const authFail = await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pending.id }, false);
        expect(authFail.failure).toBeInstanceOf(MalvoAuthRejectedError);
        expect(fixture.pendingDeletions.rows[0]).toMatchObject({ attempts: 3, lastFailureReason: 'provider_auth_failed' });

        const rejected = await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pending.id }, false);
        expect(rejected.failure).toBeInstanceOf(MalvoRequestRejectedError);
        expect(fixture.pendingDeletions.rows[0]).toMatchObject({ attempts: 4, lastFailureReason: 'request_rejected' });

        const exhausted = await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pending.id }, true);
        expect(exhausted.failure).toBeInstanceOf(Error);
        expect(fixture.pendingDeletions.rows[0]).toMatchObject({ attempts: 5, lastFailureReason: 'unexpected' });
        const exhaustedLogs = fixture.logCalls.filter(
            (entry) => (entry as { message?: string }).message === 'bank item deletion exhausted retries; pending row kept for resumption'
        );
        expect(exhaustedLogs).toHaveLength(1);

        deleteSpy.mockRestore();
        expect(await fixture.connectionsApplication.resumePendingDeletions()).toBe(1);
        const resumedJob = fixture.publisher.published.at(-1);
        expect(resumedJob?.options).toMatchObject({ jobId: itemDeletionJobId(pending.id), delayMs: undefined, retryFailed: true });

        expect(await fixture.connectionsApplication.handlePendingDeletion(resumedJob?.payload, false)).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        expect(fixture.mockDriver.deletedItemIds()).toContain(ITEM_NUBANK.toLowerCase());
        expect(await fixture.connectionsApplication.handlePendingDeletion(resumedJob?.payload, false)).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
    });

    it('ignora payload inválido na fila e tolera indisponibilidade do Redis ao enfileirar sem perder a pendência gravada', async () => {
        const fixture: Fixture = buildFixture();
        expect(await fixture.connectionsApplication.handlePendingDeletion({ pendingId: 'nao-e-uuid' })).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
        expect(fixture.logCalls.some((entry) => (entry as { message?: string }).message === 'bank item deletion payload is invalid')).toBe(
            true
        );

        const connection = fixture.seedConnection({ externalItemId: ITEM_NUBANK });
        vi.spyOn(fixture.client, 'deleteItem').mockRejectedValueOnce(new MalvoUnavailableError('rate_limited', 429, 15));
        vi.spyOn(fixture.publisher, 'publish').mockRejectedValueOnce(new Error('redis down'));

        await expect(fixture.connectionsApplication.disconnect(connection.id, false)).resolves.toBeUndefined();
        expect(fixture.pendingDeletions.rows).toHaveLength(1);
        expect(
            fixture.logCalls.some((entry) => (entry as { message?: string }).message === 'bank item deletion job could not be queued')
        ).toBe(true);

        expect(await fixture.connectionsApplication.resumePendingDeletions()).toBe(1);
    });

    it('vencimento exclui o Item só de conexão sem histórico; com conta vinculada ou lastSuccessAt mantém o Item', async () => {
        const fixture: Fixture = buildFixture();
        const overdueAt: Date = new Date(Date.now() - 61 * 60_000);
        const noHistory = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            connectorId: MOCK_CONNECTOR_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt
        });
        const withAccount = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            connectorId: 201,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt
        });
        fixture.links.link(withAccount.id, 'acc-1');
        const withSuccessItem: string = '00000000-0000-4000-8000-00000000a033';
        const withSuccess = fixture.seedConnection({
            externalItemId: withSuccessItem,
            connectorId: 202,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt,
            lastSuccessAt: new Date('2026-10-10T10:00:00.000Z')
        });

        for (const [id, connId] of [
            [ITEM_NUBANK, noHistory.id],
            [ITEM_ITAU, withAccount.id],
            [withSuccessItem, withSuccess.id]
        ] as const) {
            fixture.mockDriver.registerItem({
                id,
                clientUserId: connId,
                status: 'LOGIN_IN_PROGRESS',
                executionStatus: 'USER_AUTHORIZATION_PENDING'
            });
        }

        await fixture.connectionsApplication.check(noHistory.id);
        await fixture.connectionsApplication.check(withAccount.id);
        await fixture.connectionsApplication.check(withSuccess.id);

        expect(fixture.mockDriver.deletedItemIds()).toEqual([ITEM_NUBANK.toLowerCase()]);
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        expect(fixture.connections.rows.every((row) => row.status === 'expired')).toBe(true);
    });

    it('vencimento na última tentativa agendada com falha grava pendência só se sem histórico', async () => {
        const fixture: Fixture = buildFixture();
        const t1: Date = new Date('2026-12-31T10:00:00.000Z');
        const noHistory = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t1
        });
        const withHistory = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t1,
            lastSuccessAt: new Date('2026-10-01T10:00:00.000Z')
        });
        vi.spyOn(fixture.client, 'getItem')
            .mockRejectedValueOnce(new MalvoUnavailableError('server_error', 503, null))
            .mockRejectedValueOnce(new MalvoUnavailableError('server_error', 503, null));

        await fixture.connectionsApplication.handleScheduledCheck(
            { connectionId: noHistory.id, companyId: COMPANY_ID, authorizationRequestedAt: t1.toISOString(), stepMinutes: 60, final: true },
            true
        );
        await fixture.connectionsApplication.handleScheduledCheck(
            {
                connectionId: withHistory.id,
                companyId: COMPANY_ID,
                authorizationRequestedAt: t1.toISOString(),
                stepMinutes: 60,
                final: true
            },
            true
        );

        expect(fixture.pendingDeletions.rows).toHaveLength(1);
        expect(fixture.pendingDeletions.rows[0]).toMatchObject({
            connectionId: noHistory.id,
            externalItemId: ITEM_NUBANK,
            reason: 'expired',
            expectedAuthorizationRequestedAt: t1
        });
    });

    it('vencimento obsoleto após renovação ou reativação descarta a pendência sob a trava e bloqueia renovação concorrente', async () => {
        const fixture: Fixture = buildFixture();
        const t1: Date = new Date('2026-12-31T10:00:00.000Z');
        const t2: Date = new Date('2026-12-31T11:00:00.000Z');
        const renewed = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: t2
        });
        const active = fixture.seedConnection({
            externalItemId: ITEM_ITAU,
            status: 'active',
            authorizationRequestedAt: t1
        });
        const lockedItem: string = '00000000-0000-4000-8000-00000000a044';
        const lockedConn = fixture.seedConnection({
            externalItemId: lockedItem,
            status: 'expired',
            statusReason: 'authorization_expired',
            authorizationRequestedAt: t1
        });
        fixture.mockDriver.registerItem({ id: lockedItem, clientUserId: lockedConn.id, status: 'LOGIN_IN_PROGRESS' });

        const pRenewed = await fixture.pendingDeletionDomain.record({
            connectionId: renewed.id,
            externalItemId: ITEM_NUBANK,
            reason: 'expired',
            expectedAuthorizationRequestedAt: t1
        });
        const pActive = await fixture.pendingDeletionDomain.record({
            connectionId: active.id,
            externalItemId: ITEM_ITAU,
            reason: 'expired',
            expectedAuthorizationRequestedAt: t1
        });
        const pLocked = await fixture.pendingDeletionDomain.record({
            connectionId: lockedConn.id,
            externalItemId: lockedItem,
            reason: 'expired',
            expectedAuthorizationRequestedAt: t1
        });

        const deleteSpy = vi.spyOn(fixture.client, 'deleteItem');
        await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pRenewed.id });
        await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pActive.id });
        expect(deleteSpy).not.toHaveBeenCalled();

        let concurrentReauthError: unknown = null;
        const originalGet = fixture.client.getItem.bind(fixture.client);
        vi.spyOn(fixture.client, 'getItem').mockImplementationOnce(async (session, itemId) => {
            concurrentReauthError = await fixture.connectionsApplication.reauthorize(lockedConn.id).catch((caught: unknown) => caught);
            return originalGet(session, itemId);
        });

        await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pLocked.id });
        expect(concurrentReauthError).toMatchObject({ code: 'connections.creation_in_progress', status: 409 });
        expect(fixture.mockDriver.deletedItemIds()).toContain(lockedItem.toLowerCase());
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
    });

    it('trava ocupada na desconexão deixa pendência na fila sem falha; na fila volta com retryAfterSeconds sem gastar tentativa', async () => {
        const fixture: Fixture = liveFixture();
        const conn = fixture.seedConnection({ externalItemId: ITEM_NUBANK, status: 'active' });
        const lockKey: string = `bank-auth:connection:${conn.id}`;
        await fixture.lockRedis.acquireLock(lockKey, 60_000, 'outro-worker');

        const getSpy = vi.spyOn(fixture.client, 'getItem');
        const deleteSpy = vi.spyOn(fixture.client, 'deleteItem');

        await fixture.connectionsApplication.disconnect(conn.id, false);
        expect(fixture.connections.rows[0]?.status).toBe('disconnected');
        expect(fixture.connections.rows[0]?.deletedAt).not.toBeNull();
        expect(getSpy).not.toHaveBeenCalled();
        expect(deleteSpy).not.toHaveBeenCalled();
        expect(fixture.pendingDeletions.rows).toHaveLength(1);
        const pending = fixture.pendingDeletions.rows[0]!;
        expect(pending).toMatchObject({
            connectionId: conn.id,
            externalItemId: ITEM_NUBANK,
            reason: 'disconnected',
            attempts: 0,
            lastAttemptAt: null,
            lastFailureReason: null
        });
        expect(fixture.publisher.published).toHaveLength(1);
        expect(fixture.publisher.published[0]).toMatchObject({
            queue: QUEUES.bankConnections,
            type: MESSAGE_TYPES.bankConnectionsItemDeletionRequested,
            payload: { pendingId: pending.id },
            options: { delayMs: 10_000, retryFailed: true }
        });

        const busyDirective = await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pending.id }, true);
        expect(busyDirective).toEqual({ retryAfterSeconds: 10, failure: null });
        expect(getSpy).not.toHaveBeenCalled();
        expect(deleteSpy).not.toHaveBeenCalled();
        expect(fixture.pendingDeletions.rows[0]).toMatchObject({
            attempts: 0,
            lastAttemptAt: null,
            lastFailureReason: null
        });

        await fixture.lockRedis.releaseLock(lockKey, 'outro-worker');
        const settled = await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pending.id }, false);
        expect(settled).toEqual({ retryAfterSeconds: null, failure: null });
        expect(fixture.mockDriver.deletedItemIds()).toContain(ITEM_NUBANK.toLowerCase());
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
    });

    it('desconectar durante a criação com a Malvo no ar exclui o Item sem aninhar a trava e não deixa Item ativo', async () => {
        const fixture: Fixture = liveFixture();
        const lockSpy = vi.spyOn(fixture.lockRedis, 'acquireLock');
        const originalCreate = fixture.client.createItem.bind(fixture.client);
        let createdItemId: string = '';
        let createdConnId: string = '';
        vi.spyOn(fixture.client, 'createItem').mockImplementationOnce(async (session, input) => {
            const created = await originalCreate(session, input);
            createdItemId = created.item.id;
            createdConnId = input.clientUserId;
            await fixture.connectionsApplication.disconnect(input.clientUserId, false);
            return created;
        });

        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.connection_not_found',
            status: 404
        });
        expect(fixture.mockDriver.deletedItemIds()).toContain(createdItemId.toLowerCase());
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        expect(lockSpy.mock.calls.filter((call) => call[0] === `bank-auth:connection:${createdConnId}`)).toHaveLength(1);
    });

    it('desconexão durante a criação grava pendência na resposta ou no aviso quando a Malvo falha e conclui mesmo sem a linha da conexão', async () => {
        const fixture: Fixture = liveFixture();
        const originalCreate = fixture.client.createItem.bind(fixture.client);
        let orphanFromResponse: string = '';
        vi.spyOn(fixture.client, 'createItem').mockImplementationOnce(async (session, input) => {
            const created = await originalCreate(session, input);
            orphanFromResponse = created.item.id;
            await fixture.connectionsApplication.disconnect(input.clientUserId, false);
            return created;
        });
        const deleteSpy = vi
            .spyOn(fixture.client, 'deleteItem')
            .mockRejectedValueOnce(new MalvoUnavailableError('server_error', 503, null));

        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.connection_not_found',
            status: 404
        });
        expect(fixture.pendingDeletions.rows).toHaveLength(1);
        const orphanPending = fixture.pendingDeletions.rows[0]!;
        expect(orphanPending).toMatchObject({ externalItemId: orphanFromResponse, reason: 'orphan' });

        fixture.connections.rows = [];
        deleteSpy.mockRestore();
        await fixture.connectionsApplication.handlePendingDeletion({ pendingId: orphanPending.id });
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        expect(fixture.mockDriver.deletedItemIds()).toContain(orphanFromResponse.toLowerCase());

        const disconnectedWithoutItem = fixture.seedConnection({ externalItemId: null, status: 'awaiting_authorization' });
        await fixture.connectionsApplication.disconnect(disconnectedWithoutItem.id, false);
        const lateWebhookItem: string = '00000000-0000-4000-8000-00000000e077';
        fixture.mockDriver.registerItem({ id: lateWebhookItem, clientUserId: disconnectedWithoutItem.id, status: 'UPDATED' });
        vi.spyOn(fixture.client, 'deleteItem').mockRejectedValueOnce(new MalvoUnavailableError('server_error', 503, 20));

        const directive = await fixture.webhookApplication.process({
            event: 'item/created',
            eventId: 'evt-late-orphan',
            itemId: lateWebhookItem
        });
        expect(directive.retryAfterSeconds).toBe(20);
        expect(fixture.pendingDeletions.rows).toHaveLength(1);
        const webhookPending = fixture.pendingDeletions.rows[0]!;
        fixture.connections.rows = [];
        await fixture.connectionsApplication.handlePendingDeletion({ pendingId: webhookPending.id });
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        expect(fixture.mockDriver.deletedItemIds()).toContain(lateWebhookItem);
    });

    it('apagador da conta cancela checks em eraseAll e grava/enfileira pendências em captureBeforeRemoval sem chamar a Malvo', async () => {
        const fixture: Fixture = liveFixture();
        const active = fixture.seedConnection({ externalItemId: ITEM_NUBANK, status: 'active' });
        const failedDisconnect = fixture.seedConnection({ externalItemId: ITEM_ITAU, status: 'active' });
        const awaitingNoItem = fixture.seedConnection({
            externalItemId: null,
            status: 'awaiting_authorization',
            authorizationRequestedAt: new Date('2026-12-31T09:00:00.000Z')
        });
        fixture.connections.seed({ provider: 'pluggy', externalItemId: 'legacy-item', status: 'active' });
        fixture.seedConnection({
            externalItemId: '00000000-0000-4000-8000-00000000a088',
            status: 'revoked',
            statusReason: 'item_owner_mismatch'
        });

        const deleteSpy = vi.spyOn(fixture.client, 'deleteItem').mockRejectedValue(new MalvoUnavailableError('server_error', 503, null));
        await fixture.connectionsApplication.disconnect(failedDisconnect.id, false);
        expect(fixture.pendingDeletions.rows).toHaveLength(1);
        deleteSpy.mockClear();
        fixture.publisher.published.length = 0;
        fixture.publisher.removed.length = 0;

        expect(fixture.connectionsEraser.area).toBe(BANK_CONNECTIONS_ERASE_AREA);
        expect(await fixture.connectionsEraser.eraseAll(COMPANY_ID)).toBe(3);
        expect(fixture.publisher.removed).toHaveLength(0);
        expect(fixture.pendingDeletions.rows).toHaveLength(1);
        expect(deleteSpy).not.toHaveBeenCalled();

        await fixture.connectionsEraser.captureBeforeRemoval(COMPANY_ID);
        expect(fixture.publisher.removed.some((entry) => entry.jobId.includes(awaitingNoItem.id))).toBe(true);
        expect(deleteSpy).not.toHaveBeenCalled();
        expect(fixture.pendingDeletions.rows).toHaveLength(2);
        expect(fixture.pendingDeletions.rows.every((row) => row.reason === 'account_deleted')).toBe(true);
        expect(fixture.publisher.published).toHaveLength(2);
        expect(
            fixture.publisher.published.map((entry) => ({
                type: entry.type,
                delayMs: entry.options?.delayMs,
                ephemeral: entry.options?.ephemeral
            }))
        ).toEqual([
            {
                type: MESSAGE_TYPES.bankConnectionsItemDeletionRequested,
                delayMs: ACCOUNT_DELETION_ENQUEUE_DELAY_MS,
                ephemeral: true
            },
            {
                type: MESSAGE_TYPES.bankConnectionsItemDeletionRequested,
                delayMs: ACCOUNT_DELETION_ENQUEUE_DELAY_MS,
                ephemeral: true
            }
        ]);

        fixture.connections.rows = [];
        deleteSpy.mockRestore();

        for (const pending of [...fixture.pendingDeletions.rows]) {
            await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pending.id });
        }

        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        expect(fixture.mockDriver.deletedItemIds()).toEqual(expect.arrayContaining([ITEM_NUBANK.toLowerCase(), ITEM_ITAU.toLowerCase()]));
        expect(active.id).not.toBe(failedDisconnect.id);
    });

    it('em MALVO_DRIVER=off nada chama a Malvo e a pendência fica gravada; em mock a do banco simulado se encerra sem rede', async () => {
        const offFixture: Fixture = buildFixture({ config: { MALVO_DRIVER: 'off' } });
        const realConn = offFixture.seedConnection({ externalItemId: ITEM_NUBANK });
        const getOff = vi.spyOn(offFixture.client, 'getItem');
        const deleteOff = vi.spyOn(offFixture.client, 'deleteItem');

        await offFixture.connectionsApplication.disconnect(realConn.id, false);
        expect(getOff).not.toHaveBeenCalled();
        expect(deleteOff).not.toHaveBeenCalled();
        expect(offFixture.pendingDeletions.rows).toHaveLength(1);
        expect(offFixture.publisher.published).toHaveLength(0);

        const pendingId: string = offFixture.pendingDeletions.rows[0]!.id;
        expect(await offFixture.connectionsApplication.handlePendingDeletion({ pendingId })).toEqual({
            retryAfterSeconds: null,
            failure: null
        });
        expect(await offFixture.connectionsApplication.resumePendingDeletions()).toBe(0);
        expect(offFixture.pendingDeletions.rows).toHaveLength(1);
        expect(await offFixture.connectionsEraser.eraseAll(COMPANY_ID)).toBe(0);
        await offFixture.connectionsEraser.captureBeforeRemoval(COMPANY_ID);
        expect(offFixture.pendingDeletions.rows).toHaveLength(1);
        expect(offFixture.pendingDeletions.rows[0]?.reason).toBe('account_deleted');
        expect(offFixture.publisher.published).toHaveLength(0);
        expect(getOff).not.toHaveBeenCalled();
        expect(deleteOff).not.toHaveBeenCalled();

        const mockFixture: Fixture = buildFixture({ config: { MALVO_DRIVER: 'mock' } });
        const simulated = mockFixture.seedConnection({ externalItemId: ITEM_NUBANK });
        await mockFixture.connectionsApplication.disconnect(simulated.id, false);
        expect(mockFixture.mockDriver.deletedItemIds()).toContain(ITEM_NUBANK.toLowerCase());
        expect(mockFixture.pendingDeletions.rows).toHaveLength(0);
    });

    it('conta excluída durante a criação exclui ou guarda pendência pela resposta e ignora aviso sem prova de dono', async () => {
        const fixture: Fixture = liveFixture();
        const originalCreate = fixture.client.createItem.bind(fixture.client);

        let deletedImmediatelyItem: string = '';
        vi.spyOn(fixture.client, 'createItem').mockImplementationOnce(async (session, input) => {
            const created = await originalCreate(session, input);
            deletedImmediatelyItem = created.item.id;
            await fixture.connectionsEraser.eraseAll(COMPANY_ID);
            await fixture.connectionsEraser.captureBeforeRemoval(COMPANY_ID);
            expect(fixture.pendingDeletions.rows).toHaveLength(0);
            fixture.connections.rows = [];
            return created;
        });

        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.connection_not_found',
            status: 404
        });
        expect(fixture.mockDriver.deletedItemIds()).toContain(deletedImmediatelyItem.toLowerCase());
        expect(fixture.pendingDeletions.rows).toHaveLength(0);

        let deferredOrphanItem: string = '';
        vi.spyOn(fixture.client, 'createItem').mockImplementationOnce(async (session, input) => {
            const created = await originalCreate(session, input);
            deferredOrphanItem = created.item.id;
            await fixture.connectionsEraser.eraseAll(COMPANY_ID);
            await fixture.connectionsEraser.captureBeforeRemoval(COMPANY_ID);
            fixture.connections.rows = [];
            return created;
        });
        const deleteSpy = vi
            .spyOn(fixture.client, 'deleteItem')
            .mockRejectedValueOnce(new MalvoUnavailableError('server_error', 503, null));

        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.connection_not_found',
            status: 404
        });
        expect(fixture.pendingDeletions.rows).toHaveLength(1);
        const pending = fixture.pendingDeletions.rows[0]!;
        expect(pending).toMatchObject({ externalItemId: deferredOrphanItem, reason: 'orphan' });

        deleteSpy.mockRestore();
        await fixture.connectionsApplication.handlePendingDeletion({ pendingId: pending.id });
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        expect(fixture.mockDriver.deletedItemIds()).toContain(deferredOrphanItem.toLowerCase());

        let lostCreationConnId: string = '';
        vi.spyOn(fixture.client, 'createItem').mockImplementationOnce((_session, input) => {
            lostCreationConnId = input.clientUserId;
            return Promise.reject(new MalvoUnavailableError('timeout', null, null));
        });

        await expect(fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, VALID_CPF)).rejects.toMatchObject({
            code: 'connections.provider_unavailable',
            status: 503
        });
        await fixture.connectionsEraser.eraseAll(COMPANY_ID);
        await fixture.connectionsEraser.captureBeforeRemoval(COMPANY_ID);
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        fixture.connections.rows = [];

        const webhookOnlyItem: string = '00000000-0000-4000-8000-00000000e099';
        fixture.mockDriver.registerItem({ id: webhookOnlyItem, clientUserId: lostCreationConnId, status: 'UPDATED' });
        fixture.logCalls.length = 0;
        const webhookDeleteSpy = vi.spyOn(fixture.client, 'deleteItem');

        const directive = await fixture.webhookApplication.process({
            event: 'item/created',
            eventId: 'evt-deleted-account-no-proof',
            itemId: webhookOnlyItem
        });
        expect(directive).toEqual({ retryAfterSeconds: null, failure: null });
        expect(webhookDeleteSpy).not.toHaveBeenCalled();
        expect(fixture.mockDriver.deletedItemIds()).not.toContain(webhookOnlyItem);
        expect(fixture.pendingDeletions.rows).toHaveLength(0);
        expect(fixture.logCalls).toContainEqual({
            message: 'malvo webhook event ignored',
            identifier: 'bank-connections-webhook',
            meta: { event: 'item/created', eventId: 'evt-deleted-account-no-proof', reason: 'connection_not_found' }
        });
        expect(JSON.stringify(fixture.logCalls)).not.toContain(webhookOnlyItem);
    });

    it('retomada prioriza pendências nunca tentadas e depois as de tentativa mais antiga, sem travar atrás de lote falho', async () => {
        const fixture: Fixture = liveFixture();
        const t0: Date = new Date('2026-12-01T10:00:00.000Z');
        const t1: Date = new Date('2026-12-02T10:00:00.000Z');
        const t2: Date = new Date('2026-12-03T10:00:00.000Z');
        const t3: Date = new Date('2026-12-04T10:00:00.000Z');
        const t4: Date = new Date('2026-12-05T10:00:00.000Z');
        const t5: Date = new Date('2026-12-06T10:00:00.000Z');

        const stuckIds: string[] = [];
        for (let index = 0; index < PENDING_DELETION_BATCH; index += 1) {
            const suffix: string = String(index + 1).padStart(12, '0');
            const created = await fixture.pendingDeletionDomain.record({
                connectionId: `00000000-0000-4000-8000-${suffix}`,
                externalItemId: `00000000-0000-4000-9000-${suffix}`,
                reason: 'disconnected',
                expectedAuthorizationRequestedAt: null
            });
            stuckIds.push(created.id);
            await fixture.pendingDeletionDomain.recordFailure(created.id, 5, 'provider_unavailable', t2);
        }

        const olderAttempt = await fixture.pendingDeletionDomain.record({
            connectionId: '00000000-0000-4000-8000-00000000b001',
            externalItemId: '00000000-0000-4000-9000-00000000b001',
            reason: 'disconnected',
            expectedAuthorizationRequestedAt: null
        });
        await fixture.pendingDeletionDomain.recordFailure(olderAttempt.id, 1, 'provider_unavailable', t1);

        const neverFirst = await fixture.pendingDeletionDomain.record({
            connectionId: '00000000-0000-4000-8000-00000000b002',
            externalItemId: '00000000-0000-4000-9000-00000000b002',
            reason: 'account_deleted',
            expectedAuthorizationRequestedAt: null
        });
        const neverSecond = await fixture.pendingDeletionDomain.record({
            connectionId: '00000000-0000-4000-8000-00000000b003',
            externalItemId: '00000000-0000-4000-9000-00000000b003',
            reason: 'orphan',
            expectedAuthorizationRequestedAt: null
        });

        const stuckIndex: Map<string, number> = new Map<string, number>(stuckIds.map((id, idx) => [id, idx]));
        const createdOverrides: Map<string, Date> = new Map<string, Date>([
            [olderAttempt.id, t2],
            [neverFirst.id, t3],
            [neverSecond.id, t4]
        ]);
        fixture.pendingDeletions.rows = fixture.pendingDeletions.rows.map((row) => {
            const idx: number | undefined = stuckIndex.get(row.id);
            if (idx !== undefined) {
                return { ...row, createdAt: new Date(t0.getTime() + idx * 1000) };
            }
            const override: Date | undefined = createdOverrides.get(row.id);
            return override === undefined ? row : { ...row, createdAt: override };
        });

        expect(await fixture.connectionsApplication.resumePendingDeletions()).toBe(PENDING_DELETION_BATCH);
        const publishedIds: string[] = fixture.publisher.published.map((entry) => (entry.payload as { pendingId: string }).pendingId);
        expect(publishedIds.slice(0, 4)).toEqual([neverFirst.id, neverSecond.id, olderAttempt.id, stuckIds[0]]);

        await fixture.pendingDeletionDomain.recordFailure(neverFirst.id, 1, 'provider_unavailable', t5);
        await fixture.pendingDeletionDomain.recordFailure(neverSecond.id, 1, 'provider_unavailable', t5);
        const rotated = await fixture.pendingDeletionDomain.listForRetry(3);
        expect(rotated.map((row) => row.id)).toEqual([olderAttempt.id, stuckIds[0], stuckIds[1]]);
    });

    it('falha ao gravar pendência no vencimento interrompe antes da Malvo e descarte condicional preserva promoção', async () => {
        const fixture: Fixture = liveFixture();
        const overdueAt: Date = new Date(Date.now() - 61 * 60_000);
        const conn = fixture.seedConnection({
            externalItemId: ITEM_NUBANK,
            status: 'awaiting_authorization',
            authorizationRequestedAt: overdueAt
        });
        fixture.mockDriver.registerItem({
            id: ITEM_NUBANK,
            clientUserId: conn.id,
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING'
        });
        const deleteSpy = vi.spyOn(fixture.client, 'deleteItem');
        const recordSpy = vi.spyOn(fixture.pendingDeletionDomain, 'record').mockRejectedValueOnce(new Error('db down'));

        await expect(fixture.connectionsApplication.check(conn.id)).rejects.toThrow('db down');
        expect(deleteSpy).not.toHaveBeenCalled();
        recordSpy.mockRestore();

        const row = await fixture.pendingDeletionDomain.record({
            connectionId: conn.id,
            externalItemId: ITEM_NUBANK,
            reason: 'expired',
            expectedAuthorizationRequestedAt: overdueAt
        });
        await fixture.pendingDeletionDomain.record({
            connectionId: conn.id,
            externalItemId: ITEM_NUBANK,
            reason: 'disconnected',
            expectedAuthorizationRequestedAt: null
        });
        await fixture.pendingDeletionDomain.resolveIfExpiredVersion(row.id, overdueAt);
        expect(fixture.pendingDeletions.rows).toEqual([expect.objectContaining({ id: row.id, reason: 'disconnected' })]);
    });
});
