import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { LogService } from '../../../core/observability/log.service';
import { MetricsService } from '../../../core/observability/metrics.service';
import { RedisConnection } from '../../../core/queue/redis.connection';
import {
    buildFixture,
    CLIENT_ID,
    COMPANY_ID,
    configOf,
    Fixture,
    InMemoryLockRedis,
    ITEM_ITAU,
    ITEM_NUBANK,
    RecordingPublisher,
    SENTINEL
} from '../../../../test/support/bank-connections-fakes';
import {
    AUTHORIZATION_CHECK_ATTEMPTS,
    AUTHORIZATION_CHECK_BACKOFF_MS,
    SYNC_ATTEMPTS,
    SYNC_BACKOFF_MS
} from '../domain/bank-connections.types';
import { MalvoCredentialsPlain, MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { AuthorizationCheckPublisherService, authorizationCheckJobId } from './authorization-check-publisher.service';
import { BankConnectionLockService } from './bank-connection-lock.service';
import { BankConnectionReaderService } from './bank-connection-reader.service';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { BankConnectionsMetricsService, statusClassOf } from './bank-connections-metrics.service';
import {
    BankSyncPublisherService,
    hourStampOf,
    manualStampOf,
    safeEventJobSegment,
    syncJobId,
    webhookEventJobId
} from './bank-sync-publisher.service';
import { MalvoAuthenticatorService } from './malvo-authenticator.service';
import { MalvoAvailabilityService } from './malvo-availability.service';
import { itemDeletionJobId } from './malvo-item-deletion.service';

function withConnections(): Fixture {
    const fixture: Fixture = buildFixture();
    fixture.seedConnection({ externalItemId: ITEM_NUBANK, connectorName: 'Nubank' });
    fixture.seedConnection({ externalItemId: ITEM_ITAU, connectorName: 'Itaú' });
    return fixture;
}

describe('BankConnectionReaderService', () => {
    it('conta conexões da Malvo, ignora legadas no fan-out e informa o provider em findByIdAcrossTenants', async () => {
        const fixture: Fixture = withConnections();
        const legacy = fixture.connections.seed({ provider: 'pluggy', externalItemId: ITEM_NUBANK, status: 'active' });
        fixture.connections.setStatus(fixture.connections.rows[1]?.id ?? '', 'paused');
        const reader: BankConnectionReaderService = new BankConnectionReaderService(fixture.connectionDomain);

        expect(await reader.countActive()).toBe(2);
        expect(await reader.countConnected()).toBe(1);
        expect(await reader.listActiveAcrossTenants()).toEqual([
            { id: fixture.connections.rows[0]?.id, companyId: COMPANY_ID, provider: 'malvo' }
        ]);
        expect(await reader.countByStatusAcrossTenants()).toEqual([
            { status: 'active', total: 1 },
            { status: 'paused', total: 1 }
        ]);
        expect(await reader.findByIdAcrossTenants(fixture.connections.rows[0]?.id ?? '')).toEqual({
            id: fixture.connections.rows[0]?.id,
            companyId: COMPANY_ID,
            provider: 'malvo'
        });
        expect(await reader.findByIdAcrossTenants(legacy.id)).toEqual({
            id: legacy.id,
            companyId: COMPANY_ID,
            provider: 'pluggy'
        });
        expect(await reader.findByIdAcrossTenants('nope')).toBeNull();
    });

    it('countAuthorized conta apenas conexões ativas da Malvo com consentimento válido', async () => {
        const now: Date = new Date('2026-11-01T12:00:00.000Z');
        const fixture: Fixture = buildFixture();
        fixture.connections.seed({ externalItemId: 'item-valid-null', status: 'active', consentExpiresAt: null });
        fixture.connections.seed({
            externalItemId: 'item-valid-future',
            status: 'active',
            consentExpiresAt: new Date('2026-12-01T00:00:00.000Z')
        });
        fixture.connections.seed({
            externalItemId: 'item-expired-consent',
            status: 'active',
            consentExpiresAt: new Date('2026-11-01T12:00:00.000Z')
        });
        fixture.connections.seed({ externalItemId: 'item-attention', status: 'needs_attention', consentExpiresAt: null });
        fixture.connections.seed({ externalItemId: 'item-awaiting', status: 'awaiting_authorization', consentExpiresAt: null });
        fixture.connections.seed({ externalItemId: 'item-expired', status: 'expired', consentExpiresAt: null });
        fixture.connections.seed({ provider: 'pluggy', externalItemId: 'item-legacy', status: 'active', consentExpiresAt: null });
        const reader: BankConnectionReaderService = new BankConnectionReaderService(fixture.connectionDomain);

        expect(await reader.countConnected()).toBe(4);
        expect(await reader.countAuthorized(now)).toBe(2);
    });
});

describe('BankSyncPublisherService', () => {
    it('monta o job id neutro e determinístico para cada gatilho e muda initial por tentativa de autorização', () => {
        const at: Date = new Date('2026-10-11T09:45:12.345Z');
        const attemptOne: Date = new Date('2026-10-11T09:10:00.000Z');
        const attemptTwo: Date = new Date('2026-10-11T09:20:00.000Z');

        expect(hourStampOf(at)).toBe('2026101109');
        expect(manualStampOf(at)).toBe('202610110940');
        expect(syncJobId('c1', 'initial', at)).toBe('bank-sync-c1-initial-2026101109');
        expect(syncJobId('c1', 'initial', at, attemptOne)).toBe(`bank-sync-c1-initial-${String(attemptOne.getTime())}`);
        expect(syncJobId('c1', 'initial', at, attemptTwo)).toBe(`bank-sync-c1-initial-${String(attemptTwo.getTime())}`);
        expect(syncJobId('c1', 'initial', at, attemptOne)).not.toBe(syncJobId('c1', 'initial', at, attemptTwo));
        expect(syncJobId('c1', 'daily', at)).toBe('bank-sync-c1-daily-20261011');
        expect(syncJobId('c1', 'manual', at)).toBe('bank-sync-c1-manual-202610110940');
        expect(syncJobId('c1', 'webhook', at, null, 'evt-1')).toBe('bank-sync-c1-webhook-evt-1');
        expect(syncJobId('c1', 'webhook', at, null, 'evt-2')).toBe('bank-sync-c1-webhook-evt-2');
        expect(syncJobId('c1', 'webhook', at, null, 'evt-1')).not.toBe(syncJobId('c1', 'webhook', at, null, 'evt-2'));
        expect(webhookEventJobId('evt_1')).toBe('bank-webhook-evt_1');
        expect(webhookEventJobId('evt:with:colon')).not.toContain(':');
        expect(safeEventJobSegment('evt:1')).not.toBe(safeEventJobSegment('evt:2'));
    });

    it('o daily usa o dia de São Paulo e duas execuções do mesmo dia compartilham o job id', () => {
        const morning: string = syncJobId('c1', 'daily', new Date('2026-10-11T10:00:00.000Z'));
        const evening: string = syncJobId('c1', 'daily', new Date('2026-10-12T01:00:00.000Z'));
        const next: string = syncJobId('c1', 'daily', new Date('2026-10-12T10:00:00.000Z'));

        expect(evening).toBe(morning);
        expect(next).not.toBe(morning);
    });

    it('publica com tentativas e backoff configurados, replaceExisting no manual e espaçamento no daily', async () => {
        const queue: RecordingPublisher = new RecordingPublisher();
        const logs: BankConnectionsLogService = new BankConnectionsLogService({ warn: vi.fn() } as unknown as LogService);
        const publisher: BankSyncPublisherService = new BankSyncPublisherService(
            queue,
            { getOrNull: () => ({ companyId: COMPANY_ID }) } as never,
            logs
        );

        expect(await publisher.publishAll(['c1'], 'manual')).toBe(1);
        expect(await publisher.publishAll(['c1'], 'initial')).toBe(1);
        expect(await publisher.publishForWebhook('c1', COMPANY_ID, 'evt-a')).toBe(true);
        expect(await publisher.publishForWebhook('c1', COMPANY_ID, 'evt-b')).toBe(true);
        await publisher.publishDaily(
            [
                { id: 'c1', companyId: COMPANY_ID, provider: 'malvo' },
                { id: 'c2', companyId: COMPANY_ID, provider: 'malvo' }
            ],
            2500
        );

        expect(queue.published[0]?.options).toMatchObject({
            attempts: SYNC_ATTEMPTS,
            backoffDelayMs: SYNC_BACKOFF_MS,
            replaceExisting: true,
            retryFailed: false
        });
        expect(queue.published[0]?.options?.delayMs).toBeUndefined();
        expect(queue.published[1]?.options).toMatchObject({
            attempts: SYNC_ATTEMPTS,
            backoffDelayMs: SYNC_BACKOFF_MS,
            delayMs: 1000,
            replaceExisting: false,
            retryFailed: true
        });
        expect(queue.published[2]).toMatchObject({
            payload: { connectionId: 'c1', companyId: COMPANY_ID, trigger: 'webhook' },
            options: { jobId: 'bank-sync-c1-webhook-evt-a', delayMs: 1000, replaceExisting: false }
        });
        expect(queue.published[3]?.options?.jobId).toBe('bank-sync-c1-webhook-evt-b');
        expect(queue.published[4]?.options?.delayMs).toBe(0);
        expect(queue.published[5]?.options?.delayMs).toBe(2500);
    });

    it('falha de fila depois do commit vira warn e não derruba a chamada', async () => {
        const warn: ReturnType<typeof vi.fn> = vi.fn();
        const logs: BankConnectionsLogService = new BankConnectionsLogService({ warn } as unknown as LogService);
        const publisher: BankSyncPublisherService = new BankSyncPublisherService(
            { publish: vi.fn().mockRejectedValue(new Error('redis fora')), remove: vi.fn() },
            { getOrNull: () => ({ companyId: COMPANY_ID }) } as never,
            logs
        );

        await expect(publisher.publishAll(['c1', 'c2'], 'initial')).resolves.toBe(0);

        expect(warn).toHaveBeenCalledTimes(2);
        expect(warn.mock.calls[0]?.[0]).toMatchObject({
            identifier: 'bank-connections-sync-publish',
            meta: { connectionId: 'c1', trigger: 'initial' }
        });
    });

    it('falha alto sem contexto de company', async () => {
        const publisher: BankSyncPublisherService = new BankSyncPublisherService(
            { publish: vi.fn(), remove: vi.fn() },
            { getOrNull: () => null } as never,
            {} as never
        );

        await expect(publisher.publishAll(['c1'], 'initial')).rejects.toMatchObject({ code: 'core.missing_tenant_context' });
    });
});

describe('PluggyCredentialsEraser e BankConnectionsExporter', () => {
    it('mantém o eraser das credenciais legadas da Pluggy e é idempotente', async () => {
        const fixture: Fixture = buildFixture();
        fixture.credentials.seed(COMPANY_ID);

        expect(fixture.eraser.area).toBe('pluggy_credentials');
        expect(await fixture.eraser.eraseAll(COMPANY_ID)).toBe(1);
        expect(await fixture.eraser.eraseAll(COMPANY_ID)).toBe(0);
    });

    it('exporta credentials null e apenas conexões da Malvo com itemIdHint', async () => {
        const fixture: Fixture = withConnections();
        fixture.connections.seed({ provider: 'pluggy', externalItemId: '00000000-0000-4000-8000-00000000bbbb', connectorName: 'Legado' });
        fixture.connections.rows[0] = {
            ...(fixture.connections.rows[0] as NonNullable<(typeof fixture.connections.rows)[0]>),
            lastSuccessAt: new Date('2026-10-10T10:00:00.000Z')
        };

        const exported = await fixture.exporter.exportAll(COMPANY_ID);

        expect(fixture.exporter.area).toBe('bank_connections');
        expect(exported.credentials).toBeNull();
        expect(exported.connections).toEqual([
            expect.objectContaining({
                connectorName: 'Nubank',
                itemIdHint: '0000…a001',
                status: 'active',
                lastSuccessAt: '2026-10-10T10:00:00.000Z'
            }),
            expect.objectContaining({ connectorName: 'Itaú', itemIdHint: '0000…a002', lastSuccessAt: null })
        ]);
        const text: string = JSON.stringify(exported);
        expect(text).not.toContain(ITEM_NUBANK);
        expect(text).not.toContain('Legado');
    });

    it('exporta lista vazia quando não há conexões', async () => {
        const fixture: Fixture = buildFixture();

        expect(await fixture.exporter.exportAll(COMPANY_ID)).toEqual({ credentials: null, connections: [] });
    });
});

describe('BankConnectionsLogService e BankConnectionsMetricsService', () => {
    it('registra os identificadores de sync e provedor com níveis esperados', () => {
        const info: ReturnType<typeof vi.fn> = vi.fn();
        const warn: ReturnType<typeof vi.fn> = vi.fn();
        const error: ReturnType<typeof vi.fn> = vi.fn();
        const debug: ReturnType<typeof vi.fn> = vi.fn();
        const logs: BankConnectionsLogService = new BankConnectionsLogService({ info, warn, error, debug } as unknown as LogService);

        logs.syncFanout(2);
        logs.syncSkipped('c1', 'provider_disabled');
        logs.legacyJobIgnored('bank-connections.pluggy-item.created');
        logs.syncFinished({
            connectionId: 'c1',
            runId: 'r1',
            trigger: 'daily',
            status: 'succeeded',
            accounts: 1,
            fetched: 5,
            inserted: 5,
            updated: 0,
            duplicates: 0,
            skippedPending: 0,
            durationMs: 120,
            failureCode: null
        });
        logs.syncFinished({
            connectionId: 'c1',
            runId: 'r2',
            trigger: 'daily',
            status: 'failed',
            accounts: 0,
            fetched: 0,
            inserted: 0,
            updated: 0,
            duplicates: 0,
            skippedPending: 0,
            durationMs: 80,
            failureCode: 'provider_unavailable'
        });
        logs.syncCompanyMismatch('c1');
        logs.syncItemOwnerMismatch('c1');
        logs.syncAuthFailed('c1');
        logs.syncInvalidPayload();
        logs.syncAccountFailed('c1', 'Error');
        logs.providerCall('auth', 200, null, null);
        logs.providerCall('item', 429, 'rate_limited', 60);
        logs.webhookRefused('stale');
        logs.webhookInvalidPayload();
        logs.webhookPublishFailed('item/updated', 'evt-1', new Error('redis'));
        logs.webhookAccepted('item/updated', 'evt-1');
        logs.webhookIgnored('item/login_succeeded', 'evt-2', 'unhandled_event');
        logs.webhookProcessed('item/updated', 'evt-1', 'c1', 'sync_queued');
        logs.webhookOrphanDeleteFailed('item/created', 'evt-3', 'c1', new Error('503'));
        logs.itemDeletionOwnerMismatch('c1');
        logs.itemDeletionSettled('p1', 'c1', 'disconnected', 'deleted');
        logs.itemDeletionSkipped('p1', 'c1', 'provider_disabled');
        logs.itemDeletionRetryScheduled('p1', 'c1', 'disconnected', 1, 'provider_unavailable', new Error('503'));
        logs.itemDeletionExhausted('p1', 'c1', 'disconnected', 5, 'provider_unavailable', new Error('503'));
        logs.itemDeletionPublishFailed('p1', 'c1', new Error('redis'));
        logs.itemDeletionInvalidPayload();
        logs.itemDeletionResumed(2);

        expect(info.mock.calls.map((call: unknown[]) => (call[0] as { identifier: string }).identifier)).toEqual([
            'bank-connections-sync-fanout',
            'bank-connections-sync',
            'bank-connections-sync',
            'bank-connections-sync',
            'bank-connections-webhook',
            'bank-connections-webhook',
            'bank-connections-webhook',
            'bank-connections-item',
            'bank-connections-item',
            'bank-connections-item'
        ]);
        expect(error.mock.calls.map((call: unknown[]) => (call[0] as { meta: { reason?: string } }).meta.reason)).toEqual([
            'company_mismatch',
            'item_owner_mismatch',
            'provider_auth_failed',
            'invalid_payload',
            'item_owner_mismatch',
            'disconnected',
            'invalid_payload'
        ]);
        expect(debug.mock.calls[0]?.[0]).toMatchObject({ identifier: 'bank-connections-provider' });
        expect(warn.mock.calls[2]?.[0]).toMatchObject({
            meta: { endpoint: 'item', status: 429, reason: 'rate_limited', retryAfterSeconds: 60 }
        });
        expect(warn.mock.calls[3]?.[0]).toMatchObject({ identifier: 'bank-connections-webhook', meta: { reason: 'stale' } });
        expect(warn.mock.calls[4]?.[0]).toMatchObject({ identifier: 'bank-connections-webhook', meta: { reason: 'invalid_payload' } });
        expect(warn.mock.calls[5]?.[0]).toMatchObject({ identifier: 'bank-connections-webhook', meta: { eventId: 'evt-1' } });
        expect(warn.mock.calls[6]?.[0]).toMatchObject({ identifier: 'bank-connections-webhook', meta: { eventId: 'evt-3' } });
        expect(warn.mock.calls[7]?.[0]).toMatchObject({ identifier: 'bank-connections-item', meta: { pendingId: 'p1', attempts: 1 } });
        expect(warn.mock.calls[8]?.[0]).toMatchObject({ identifier: 'bank-connections-sync-publish', meta: { pendingId: 'p1' } });
        expect(itemDeletionJobId('p1')).toBe('bank-item-delete-p1');
    });

    it('emite métricas neutras do provedor e da sincronização', () => {
        const count: ReturnType<typeof vi.fn> = vi.fn();
        const observe: ReturnType<typeof vi.fn> = vi.fn();
        const gauge: ReturnType<typeof vi.fn> = vi.fn();
        const metrics: BankConnectionsMetricsService = new BankConnectionsMetricsService({
            count,
            observe,
            gauge
        } as unknown as MetricsService);

        metrics.providerRequest('auth', 200);
        metrics.syncFinished('manual', 'succeeded', 1.5);
        metrics.transactionsFetched(0);
        metrics.transactionsFetched(12);
        metrics.connections('active', 3);

        expect(count.mock.calls).toEqual([
            ['vera_bank_provider_requests_total', { endpoint: 'auth', status: '2xx' }],
            ['vera_bank_sync_total', { trigger: 'manual', result: 'succeeded' }],
            ['vera_bank_transactions_fetched_total', {}, 12]
        ]);
        expect(observe).toHaveBeenCalledWith('vera_bank_sync_duration_seconds', 1.5);
        expect(gauge).toHaveBeenCalledWith('vera_bank_connections', 3, { status: 'active' });
    });

    it.each([
        [200, '2xx'],
        [302, 'other'],
        [100, 'other'],
        [401, '4xx'],
        [429, '429'],
        [503, '5xx'],
        [null, 'network']
    ])('classifica o status %s como %s', (status, expected) => {
        expect(statusClassOf(status)).toBe(expected);
    });
});

describe('MalvoAvailabilityService e MalvoAuthenticatorService', () => {
    it('bloqueia quando MALVO_DRIVER=off e libera em mock ou live', () => {
        const blocked: MalvoAvailabilityService = new MalvoAvailabilityService(configOf({ MALVO_DRIVER: 'off' }));
        const mock: MalvoAvailabilityService = new MalvoAvailabilityService(configOf({ MALVO_DRIVER: 'mock' }));
        const live: MalvoAvailabilityService = new MalvoAvailabilityService(configOf({ MALVO_DRIVER: 'live' }));

        expect(blocked.driver).toBe('off');
        expect(blocked.enabled).toBe(false);
        expect(() => {
            blocked.assertEnabled();
        }).toThrowError('connections.provider_disabled');
        expect(mock.enabled).toBe(true);
        expect(() => {
            mock.assertEnabled();
        }).not.toThrow();
        expect(live.enabled).toBe(true);
        expect(() => {
            live.assertEnabled();
        }).not.toThrow();
    });

    it('reutiliza a sessão em cache e reautentica uma única vez quando a sessão em cache toma 401', async () => {
        const authenticate = vi
            .fn<(credentials: MalvoCredentialsPlain) => Promise<MalvoSession>>()
            .mockResolvedValueOnce(new MalvoSession('token-1'))
            .mockResolvedValueOnce(new MalvoSession('token-2'));
        const config = configOf({ MALVO_DRIVER: 'live', MALVO_CLIENT_ID: CLIENT_ID, MALVO_CLIENT_SECRET: SENTINEL });
        const authenticator: MalvoAuthenticatorService = new MalvoAuthenticatorService(
            { authenticate } as never,
            new MalvoAvailabilityService(config),
            config
        );

        const first: string = await authenticator.withSession((session: MalvoSession) => Promise.resolve(session.headerValue()));
        const second: string = await authenticator.withSession((session: MalvoSession) => Promise.resolve(session.headerValue()));
        expect(first).toBe('token-1');
        expect(second).toBe('token-1');
        expect(authenticate).toHaveBeenCalledTimes(1);
        expect(authenticate.mock.calls[0]?.[0].pair()).toEqual({ clientId: CLIENT_ID, clientSecret: SENTINEL });

        const seen: string[] = [];
        const retried: string = await authenticator.withSession((session: MalvoSession) => {
            seen.push(session.headerValue());
            if (session.headerValue() === 'token-1') {
                return Promise.reject(new MalvoAuthRejectedError());
            }
            return Promise.resolve('ok');
        });
        expect(retried).toBe('ok');
        expect(seen).toEqual(['token-1', 'token-2']);
        expect(authenticate).toHaveBeenCalledTimes(2);
    });

    it('não repete quando sessão fresca toma 401, propaga erro comum sem invalidar e bloqueia em off', async () => {
        const authenticate = vi.fn().mockResolvedValue(new MalvoSession('token-fresh'));
        const config = configOf({ MALVO_CLIENT_ID: null, MALVO_CLIENT_SECRET: null });
        const authenticator: MalvoAuthenticatorService = new MalvoAuthenticatorService(
            { authenticate } as never,
            new MalvoAvailabilityService(config),
            config
        );

        await expect(authenticator.withSession(() => Promise.reject(new MalvoAuthRejectedError()))).rejects.toBeInstanceOf(
            MalvoAuthRejectedError
        );
        expect(authenticate).toHaveBeenCalledTimes(1);

        await expect(
            authenticator.withSession(() => Promise.reject(new MalvoUnavailableError('server_error', 503, null)))
        ).rejects.toBeInstanceOf(MalvoUnavailableError);
        await authenticator.withSession(() => Promise.resolve('cached'));
        expect(authenticate).toHaveBeenCalledTimes(2);

        authenticator.invalidate();
        await authenticator.withSession(() => Promise.resolve('refreshed'));
        expect(authenticate).toHaveBeenCalledTimes(3);

        const offConfig = configOf({ MALVO_DRIVER: 'off' });
        const offAuth: MalvoAuthenticatorService = new MalvoAuthenticatorService(
            { authenticate: vi.fn() } as never,
            new MalvoAvailabilityService(offConfig),
            offConfig
        );
        expect(offAuth.enabled).toBe(false);
        await expect(offAuth.withSession(() => Promise.resolve('never'))).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });

        const httpsAvailability: MalvoAvailabilityService = new MalvoAvailabilityService(
            configOf({
                APP_URL: 'https://app.vera.example',
                MALVO_INCLUDE_SANDBOX: true,
                MALVO_WEBHOOK_BASE_URL: 'https://api.vera.example'
            })
        );
        expect(httpsAvailability.includeSandbox).toBe(true);
        expect(httpsAvailability.oauthRedirectUriFor('c1')).toBe('https://app.vera.example/bank-return?connection=c1');
        expect(httpsAvailability.webhookUrl()).toBe('https://api.vera.example/webhooks/malvo');
        expect(new MalvoAvailabilityService(configOf({ APP_URL: 'http://localhost:5173' })).oauthRedirectUriFor('c1')).toBeNull();
        expect(new MalvoAvailabilityService(configOf({ MALVO_WEBHOOK_BASE_URL: null })).webhookUrl()).toBeNull();
    });
});

describe('AuthorizationCheckPublisherService', () => {
    it('agenda verificações aos 2, 10, 30 e 60 minutos levando authorizationRequestedAt no payload e no jobId sem dois-pontos', async () => {
        const queue: RecordingPublisher = new RecordingPublisher();
        const warn: ReturnType<typeof vi.fn> = vi.fn();
        const service: AuthorizationCheckPublisherService = new AuthorizationCheckPublisherService(
            queue,
            new BankConnectionsLogService({ warn } as unknown as LogService)
        );
        const requestedAt: Date = new Date('2026-12-31T10:00:00.000Z');
        const version: string = String(requestedAt.getTime());

        await service.schedule('c1', COMPANY_ID, requestedAt);
        await service.cancel('c1', null);
        expect(queue.removed).toHaveLength(0);
        await service.cancel('c1', requestedAt);

        expect(queue.published.map((entry) => entry.payload)).toEqual([
            {
                connectionId: 'c1',
                companyId: COMPANY_ID,
                authorizationRequestedAt: requestedAt.toISOString(),
                stepMinutes: 2,
                final: false
            },
            {
                connectionId: 'c1',
                companyId: COMPANY_ID,
                authorizationRequestedAt: requestedAt.toISOString(),
                stepMinutes: 10,
                final: false
            },
            {
                connectionId: 'c1',
                companyId: COMPANY_ID,
                authorizationRequestedAt: requestedAt.toISOString(),
                stepMinutes: 30,
                final: false
            },
            { connectionId: 'c1', companyId: COMPANY_ID, authorizationRequestedAt: requestedAt.toISOString(), stepMinutes: 60, final: true }
        ]);
        expect(queue.published.map((entry) => entry.options)).toEqual([
            {
                jobId: authorizationCheckJobId('c1', requestedAt, 2),
                delayMs: 120_000,
                attempts: AUTHORIZATION_CHECK_ATTEMPTS,
                backoffDelayMs: AUTHORIZATION_CHECK_BACKOFF_MS,
                replaceExisting: true
            },
            {
                jobId: authorizationCheckJobId('c1', requestedAt, 10),
                delayMs: 600_000,
                attempts: AUTHORIZATION_CHECK_ATTEMPTS,
                backoffDelayMs: AUTHORIZATION_CHECK_BACKOFF_MS,
                replaceExisting: true
            },
            {
                jobId: authorizationCheckJobId('c1', requestedAt, 30),
                delayMs: 1_800_000,
                attempts: AUTHORIZATION_CHECK_ATTEMPTS,
                backoffDelayMs: AUTHORIZATION_CHECK_BACKOFF_MS,
                replaceExisting: true
            },
            {
                jobId: authorizationCheckJobId('c1', requestedAt, 60),
                delayMs: 3_600_000,
                attempts: AUTHORIZATION_CHECK_ATTEMPTS,
                backoffDelayMs: AUTHORIZATION_CHECK_BACKOFF_MS,
                replaceExisting: true
            }
        ]);
        expect(queue.published.every((entry) => !(entry.options?.jobId ?? '').includes(':'))).toBe(true);
        expect(queue.removed.map((entry) => entry.jobId)).toEqual([
            `bank-auth-check-c1-${version}-2m`,
            `bank-auth-check-c1-${version}-10m`,
            `bank-auth-check-c1-${version}-30m`,
            `bank-auth-check-c1-${version}-60m`
        ]);

        const failing: AuthorizationCheckPublisherService = new AuthorizationCheckPublisherService(
            { publish: vi.fn().mockRejectedValue(new Error('redis fora')), remove: vi.fn() },
            new BankConnectionsLogService({ warn } as unknown as LogService)
        );
        await expect(failing.schedule('c2', COMPANY_ID, requestedAt)).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledTimes(4);

        const immediate: RecordingPublisher = new RecordingPublisher();
        const immediateService: AuthorizationCheckPublisherService = new AuthorizationCheckPublisherService(
            immediate,
            new BankConnectionsLogService({ warn } as unknown as LogService)
        );
        await immediateService.publishFinalNow([{ id: 'c3', companyId: COMPANY_ID, authorizationRequestedAt: requestedAt }]);
        expect(immediate.published).toEqual([
            {
                queue: 'vera-bank-connections',
                type: 'bank-connections.authorization-check.requested',
                payload: {
                    connectionId: 'c3',
                    companyId: COMPANY_ID,
                    authorizationRequestedAt: requestedAt.toISOString(),
                    stepMinutes: 60,
                    final: true
                },
                options: {
                    jobId: authorizationCheckJobId('c3', requestedAt, 60),
                    delayMs: 0,
                    attempts: AUTHORIZATION_CHECK_ATTEMPTS,
                    backoffDelayMs: AUTHORIZATION_CHECK_BACKOFF_MS,
                    replaceExisting: true
                }
            }
        ]);
    });
});

describe('BankConnectionLockService', () => {
    it('trava por conexão e por empresa/banco com TTL acima dos timeouts, solta só pelo dono e bloqueia sem company', async () => {
        const redis: InMemoryLockRedis = new InMemoryLockRedis();
        const acquireSpy = vi.spyOn(redis, 'acquireLock');
        const releaseSpy = vi.spyOn(redis, 'releaseLock');
        const warn: ReturnType<typeof vi.fn> = vi.fn();
        const logs: BankConnectionsLogService = new BankConnectionsLogService({ warn } as unknown as LogService);
        const context: AppContext = { getOrNull: () => ({ companyId: COMPANY_ID }) } as unknown as AppContext;
        const service: BankConnectionLockService = new BankConnectionLockService(
            redis as unknown as RedisConnection,
            context,
            logs,
            configOf({ MALVO_HTTP_TIMEOUT_MS: 10_000 })
        );

        const lowerId: string = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const upperId: string = lowerId.toUpperCase();
        const inside = await service.runForConnection(lowerId, async () => {
            expect(await service.runForConnection(upperId, () => Promise.resolve('nested'))).toEqual({ acquired: false });
            expect(await redis.releaseLock(`bank-auth:connection:${lowerId}`, 'outro-dono')).toBe(false);
            return 'ok';
        });
        expect(inside).toEqual({ acquired: true, value: 'ok' });
        expect(acquireSpy.mock.calls[0]?.[0]).toBe(`bank-auth:connection:${lowerId}`);
        expect(acquireSpy.mock.calls[0]?.[1]).toBe(175_000);
        expect(releaseSpy).toHaveBeenCalledTimes(2);
        expect(redis.held.size).toBe(0);

        const upperCompanyService: BankConnectionLockService = new BankConnectionLockService(
            redis as unknown as RedisConnection,
            { getOrNull: () => ({ companyId: COMPANY_ID.toUpperCase() }) } as unknown as AppContext,
            logs,
            configOf({ MALVO_HTTP_TIMEOUT_MS: 10_000 })
        );
        await expect(
            service.runForConnector(612, async () => {
                expect(await upperCompanyService.runForConnector(612, () => Promise.resolve('dup'))).toEqual({ acquired: false });
                throw new Error('falha');
            })
        ).rejects.toThrow('falha');
        expect(redis.held.size).toBe(0);

        const noTenant: BankConnectionLockService = new BankConnectionLockService(
            redis as unknown as RedisConnection,
            { getOrNull: () => null } as unknown as AppContext,
            logs,
            configOf()
        );
        await expect(noTenant.runForConnector(612, () => Promise.resolve('x'))).rejects.toMatchObject({
            code: 'core.missing_tenant_context'
        });
        expect(warn).not.toHaveBeenCalled();
    });

    it('falha ao soltar a trava no Redis vira warn só com nome do erro e preserva resultado ou erro original do trabalho', async () => {
        const redis: InMemoryLockRedis = new InMemoryLockRedis();
        const warn: ReturnType<typeof vi.fn> = vi.fn();
        const logs: BankConnectionsLogService = new BankConnectionsLogService({ warn } as unknown as LogService);
        const context: AppContext = { getOrNull: () => ({ companyId: COMPANY_ID }) } as unknown as AppContext;
        const service: BankConnectionLockService = new BankConnectionLockService(
            redis as unknown as RedisConnection,
            context,
            logs,
            configOf()
        );
        vi.spyOn(redis, 'releaseLock').mockRejectedValue(new TypeError('redis_offline_secret'));

        const outcome = await service.runForConnection('conn-ok', () => Promise.resolve({ authorizationUrl: 'https://bank.example/url' }));
        expect(outcome).toEqual({ acquired: true, value: { authorizationUrl: 'https://bank.example/url' } });

        await expect(service.runForConnection('conn-err', () => Promise.reject(new RangeError('erro_original')))).rejects.toThrow(
            'erro_original'
        );

        expect(warn).toHaveBeenCalledTimes(2);
        expect(warn.mock.calls[0]?.[0]).toEqual({
            message: 'bank connection lock could not be released',
            identifier: 'bank-connections-item',
            meta: { reason: 'lock_release_failed', errorName: 'TypeError' }
        });
        expect(JSON.stringify(warn.mock.calls)).not.toContain('redis_offline_secret');
    });
});
