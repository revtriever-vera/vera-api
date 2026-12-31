import { Injectable } from '@nestjs/common';
import { LogEntry, LogService } from '../../../core/observability/log.service';

const PROVIDER: string = 'bank-connections-provider';
const ITEM: string = 'bank-connections-item';
const WEBHOOK: string = 'bank-connections-webhook';
const SYNC_PUBLISH: string = 'bank-connections-sync-publish';
const SYNC_FANOUT: string = 'bank-connections-sync-fanout';
const SYNC: string = 'bank-connections-sync';

export interface SyncLogFields {
    readonly connectionId: string;
    readonly runId: string;
    readonly trigger: string;
    readonly status: string;
    readonly accounts: number;
    readonly fetched: number;
    readonly inserted: number;
    readonly updated: number;
    readonly duplicates: number;
    readonly skippedPending: number;
    readonly durationMs: number;
    readonly failureCode: string | null;
}

export type ProviderEndpoint =
    'auth' | 'connectors' | 'item' | 'item_create' | 'item_reauthorize' | 'item_delete' | 'accounts' | 'transactions';

@Injectable()
export class BankConnectionsLogService {
    public constructor(private readonly logService: LogService) {}

    public syncPublishFailed(connectionId: string, trigger: string, error: unknown): void {
        this.logService.warn({
            message: 'bank sync request could not be queued',
            identifier: SYNC_PUBLISH,
            meta: { connectionId, trigger },
            error
        });
    }

    public syncFanout(connections: number): void {
        this.logService.info({ message: 'bank daily synchronization queued', identifier: SYNC_FANOUT, meta: { connections } });
    }

    public syncFinished(fields: SyncLogFields): void {
        const entry: LogEntry = { message: 'bank synchronization finished', identifier: SYNC, meta: { ...fields } };
        if (fields.status === 'failed') {
            this.logService.warn(entry);
            return;
        }
        this.logService.info(entry);
    }

    public syncSkipped(connectionId: string, reason: string): void {
        this.logService.info({ message: 'bank synchronization skipped', identifier: SYNC, meta: { connectionId, reason } });
    }

    public syncCompanyMismatch(connectionId: string): void {
        this.logService.error({
            message: 'bank synchronization refused: payload company differs from the connection company',
            identifier: SYNC,
            meta: { connectionId, reason: 'company_mismatch' }
        });
    }

    public syncItemOwnerMismatch(connectionId: string): void {
        this.logService.error({
            message: 'bank synchronization refused: item owner does not match the connection',
            identifier: SYNC,
            meta: { connectionId, reason: 'item_owner_mismatch' }
        });
    }

    public syncAuthFailed(connectionId: string): void {
        this.logService.error({
            message: 'malvo installation authentication failed',
            identifier: SYNC,
            meta: { connectionId, reason: 'provider_auth_failed' }
        });
    }

    public syncInvalidPayload(): void {
        this.logService.error({
            message: 'bank synchronization payload is invalid',
            identifier: SYNC,
            meta: { reason: 'invalid_payload' }
        });
    }

    public syncAccountFailed(connectionId: string, errorName: string): void {
        this.logService.warn({
            message: 'bank account synchronization failed',
            identifier: SYNC,
            meta: { connectionId, reason: 'account_failed', errorName }
        });
    }

    public syncItemStateSaveFailed(connectionId: string, errorName: string): void {
        this.logService.warn({
            message: 'bank connection state could not be saved after provider error',
            identifier: SYNC,
            meta: { connectionId, reason: 'item_state_save_failed', errorName }
        });
    }

    public legacyJobIgnored(type: string): void {
        this.logService.info({
            message: 'legacy bank provider job ignored',
            identifier: SYNC,
            meta: { type, reason: 'legacy_provider' }
        });
    }

    public providerCall(endpoint: ProviderEndpoint, status: number | null, reason: string | null, retryAfterSeconds: number | null): void {
        const entry: LogEntry = {
            message: 'malvo request finished',
            identifier: PROVIDER,
            meta: { endpoint, status, reason, retryAfterSeconds }
        };
        if (reason === null) {
            this.logService.debug(entry);
            return;
        }
        this.logService.warn(entry);
    }

    public connectionStarted(connectionId: string, connectorId: number, hasRedirect: boolean): void {
        this.logService.info({
            message: 'bank connection authorization started',
            identifier: ITEM,
            meta: { connectionId, connectorId, hasRedirect }
        });
    }

    public connectionStartUncertain(connectionId: string, connectorId: number, outcome: string): void {
        this.logService.warn({
            message: 'bank connection creation outcome uncertain; kept awaiting confirmation',
            identifier: ITEM,
            meta: { connectionId, connectorId, outcome }
        });
    }

    public connectionReauthorized(connectionId: string, hasRedirect: boolean): void {
        this.logService.info({
            message: 'bank connection reauthorization started',
            identifier: ITEM,
            meta: { connectionId, hasRedirect }
        });
    }

    public previousItemDeleteFailed(connectionId: string, error: unknown): void {
        this.logService.warn({
            message: 'previous bank item could not be deleted on restart',
            identifier: ITEM,
            meta: { connectionId, outcome: 'previous_delete_failed' },
            error
        });
    }

    public authorizationChecked(connectionId: string, outcome: string, providerStatus: string | null): void {
        this.logService.info({
            message: 'bank connection authorization checked',
            identifier: ITEM,
            meta: { connectionId, outcome, providerStatus }
        });
    }

    public authorizationCheckSkipped(connectionId: string, reason: string): void {
        this.logService.info({
            message: 'bank authorization check skipped',
            identifier: ITEM,
            meta: { connectionId, reason }
        });
    }

    public authorizationCheckPublishFailed(connectionId: string, stepMinutes: number, error: unknown): void {
        this.logService.warn({
            message: 'bank authorization check could not be queued',
            identifier: SYNC_PUBLISH,
            meta: { connectionId, stepMinutes },
            error
        });
    }

    public authorizationCheckInvalidPayload(): void {
        this.logService.error({
            message: 'bank authorization check payload is invalid',
            identifier: ITEM,
            meta: { reason: 'invalid_payload' }
        });
    }

    public providerAuthFailed(connectionId: string | null): void {
        this.logService.error({
            message: 'malvo installation authentication rejected',
            identifier: ITEM,
            meta: { connectionId, reason: 'provider_auth_failed' }
        });
    }

    public lockReleaseFailed(errorName: string): void {
        this.logService.warn({
            message: 'bank connection lock could not be released',
            identifier: ITEM,
            meta: { reason: 'lock_release_failed', errorName }
        });
    }

    public webhookRefused(reason: string): void {
        this.logService.warn({
            message: 'malvo webhook signature rejected',
            identifier: WEBHOOK,
            meta: { reason }
        });
    }

    public webhookInvalidPayload(): void {
        this.logService.warn({
            message: 'malvo webhook payload is invalid',
            identifier: WEBHOOK,
            meta: { reason: 'invalid_payload' }
        });
    }

    public webhookPublishFailed(event: string, eventId: string, error: unknown): void {
        this.logService.warn({
            message: 'malvo webhook event could not be queued',
            identifier: WEBHOOK,
            meta: { event, eventId },
            error
        });
    }

    public webhookAccepted(event: string, eventId: string): void {
        this.logService.info({
            message: 'malvo webhook event queued',
            identifier: WEBHOOK,
            meta: { event, eventId }
        });
    }

    public webhookIgnored(event: string | null, eventId: string | null, reason: string): void {
        this.logService.info({
            message: 'malvo webhook event ignored',
            identifier: WEBHOOK,
            meta: { event, eventId, reason }
        });
    }

    public webhookProcessed(event: string, eventId: string, connectionId: string, outcome: string): void {
        this.logService.info({
            message: 'malvo webhook event processed',
            identifier: WEBHOOK,
            meta: { event, eventId, connectionId, outcome }
        });
    }

    public webhookOrphanDeleteFailed(event: string, eventId: string, connectionId: string, error: unknown): void {
        this.logService.warn({
            message: 'malvo webhook orphan item could not be deleted',
            identifier: WEBHOOK,
            meta: { event, eventId, connectionId },
            error
        });
    }

    public itemDeletionOwnerMismatch(connectionId: string): void {
        this.logService.error({
            message: 'bank item deletion refused: item owner does not match the connection',
            identifier: ITEM,
            meta: { connectionId, reason: 'item_owner_mismatch' }
        });
    }

    public itemDeletionSettled(pendingId: string, connectionId: string, reason: string, outcome: string): void {
        this.logService.info({
            message: 'bank item deletion settled',
            identifier: ITEM,
            meta: { pendingId, connectionId, reason, outcome }
        });
    }

    public itemDeletionSkipped(pendingId: string | null, connectionId: string | null, reason: string): void {
        this.logService.info({
            message: 'bank item deletion skipped',
            identifier: ITEM,
            meta: { pendingId, connectionId, reason }
        });
    }

    public itemDeletionRetryScheduled(
        pendingId: string,
        connectionId: string,
        reason: string,
        attempts: number,
        failureReason: string,
        error: unknown
    ): void {
        this.logService.warn({
            message: 'bank item deletion failed; retry scheduled',
            identifier: ITEM,
            meta: { pendingId, connectionId, reason, attempts, failureReason },
            error
        });
    }

    public itemDeletionExhausted(
        pendingId: string,
        connectionId: string,
        reason: string,
        attempts: number,
        failureReason: string,
        error: unknown
    ): void {
        this.logService.error({
            message: 'bank item deletion exhausted retries; pending row kept for resumption',
            identifier: ITEM,
            meta: { pendingId, connectionId, reason, attempts, failureReason },
            error
        });
    }

    public itemDeletionPublishFailed(pendingId: string, connectionId: string, error: unknown): void {
        this.logService.warn({
            message: 'bank item deletion job could not be queued',
            identifier: SYNC_PUBLISH,
            meta: { pendingId, connectionId },
            error
        });
    }

    public itemDeletionInvalidPayload(): void {
        this.logService.error({
            message: 'bank item deletion payload is invalid',
            identifier: ITEM,
            meta: { reason: 'invalid_payload' }
        });
    }

    public itemDeletionResumed(total: number): void {
        this.logService.info({
            message: 'pending bank item deletions resumed',
            identifier: ITEM,
            meta: { total }
        });
    }
}
