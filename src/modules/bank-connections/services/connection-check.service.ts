import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import { ProviderUnavailableError, SyncQueueUnavailableError } from '../domain/bank-connections.errors';
import {
    BankConnection,
    BankPendingItemDeletion,
    CONNECTION_STATUSES,
    ConnectionIdentity,
    MALVO_PROVIDER,
    SYNC_TRIGGERS
} from '../domain/bank-connections.types';
import { AuthorizationOutcome, authorizationOutcomeOf, isAuthorizationExpired, sameTimestamp } from '../domain/connection-status';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoClientPort, MalvoItem } from '../ports/malvo-client.port';
import { AuthorizationCheckBody, authorizationCheckPayloadSchema } from '../validation/bank-connections.schemas';
import { AuthorizationCheckPublisherService } from './authorization-check-publisher.service';
import { BankConnectionLockService, LockOutcome } from './bank-connection-lock.service';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { BankSyncPublisherService } from './bank-sync-publisher.service';
import { MalvoAuthenticatorService } from './malvo-authenticator.service';
import { MalvoItemDeletionService } from './malvo-item-deletion.service';

export interface AuthorizationCheckDirective {
    readonly retryAfterSeconds: number | null;
    readonly failure: unknown;
}

type CheckMode = 'inspect' | 'expire';

export type SettleOutcome = 'settled' | 'revoked' | 'still_awaiting' | 'unchanged';

export interface OutcomeResult {
    readonly connection: BankConnection;
    readonly syncQueueFailed: boolean;
    readonly outcome: SettleOutcome;
}

interface CommittedExpiration {
    readonly expired: BankConnection;
    readonly pending: BankPendingItemDeletion | null;
}

const NO_DIRECTIVE: AuthorizationCheckDirective = { retryAfterSeconds: null, failure: null };
const LOCK_BUSY_RETRY_SECONDS: number = 10;

@Injectable()
export class ConnectionCheckService {
    public constructor(
        private readonly connections: BankConnectionDomain,
        private readonly authenticator: MalvoAuthenticatorService,
        private readonly syncPublisher: BankSyncPublisherService,
        private readonly checkPublisher: AuthorizationCheckPublisherService,
        private readonly itemDeletion: MalvoItemDeletionService,
        private readonly locks: BankConnectionLockService,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async checkOne(connectionId: string): Promise<BankConnection> {
        this.authenticator.assertEnabled();
        const locked: LockOutcome<BankConnection> = await this.locks.runForConnection(connectionId, async (): Promise<BankConnection> =>
            this.checkLocked(await this.connections.require(connectionId))
        );
        return locked.acquired ? locked.value : this.connections.require(connectionId);
    }

    public async checkLocked(connection: BankConnection): Promise<BankConnection> {
        if (connection.status === CONNECTION_STATUSES.active) {
            await this.ensureInitialSync(connection, connection.authorizationRequestedAt);
            return connection;
        }
        if (connection.status !== CONNECTION_STATUSES.awaitingAuthorization) {
            return connection;
        }
        const overdue: boolean = isAuthorizationExpired(connection);
        if (connection.externalItemId === null) {
            return overdue ? this.expireAwaiting(connection) : connection;
        }
        const item: MalvoItem | null = await this.fetchItemForHttp(connection.id, connection.externalItemId);
        return (await this.applyOutcome(connection, item, overdue ? 'expire' : 'inspect')).connection;
    }

    public async ensureInitialSync(connection: BankConnection, requestedAt: Date | null): Promise<boolean> {
        if (requestedAt === null) {
            return true;
        }
        if (connection.lastSuccessAt !== null && connection.lastSuccessAt.getTime() >= requestedAt.getTime()) {
            await this.checkPublisher.cancel(connection.id, requestedAt);
            return true;
        }
        if (await this.connections.hasRunningSync(connection.id, requestedAt)) {
            return true;
        }
        const queued: boolean = await this.queueInitialSync(connection, requestedAt);
        if (queued) {
            this.logs.authorizationChecked(connection.id, 'initial_sync_queued', connection.providerStatus);
        }
        return queued;
    }

    public async scheduleChecks(connectionId: string, companyId: string, requestedAt: Date): Promise<void> {
        await this.checkPublisher.schedule(connectionId, companyId, requestedAt);
    }

    public async cancelChecks(connectionId: string, requestedAt: Date | null): Promise<void> {
        await this.checkPublisher.cancel(connectionId, requestedAt);
    }

    public async settleAwaitingFromItem(connection: BankConnection, item: MalvoItem | null): Promise<OutcomeResult> {
        const mode: CheckMode = isAuthorizationExpired(connection) ? 'expire' : 'inspect';
        return this.applyOutcome(connection, item, mode);
    }

    public async handleScheduled(payload: unknown, lastAttempt: boolean = false): Promise<AuthorizationCheckDirective> {
        const parsed: z.SafeParseReturnType<unknown, AuthorizationCheckBody> = authorizationCheckPayloadSchema.safeParse(payload);
        if (!parsed.success) {
            this.logs.authorizationCheckInvalidPayload();
            return NO_DIRECTIVE;
        }
        if (!this.authenticator.enabled) {
            this.logs.authorizationCheckSkipped(parsed.data.connectionId, 'provider_disabled');
            return NO_DIRECTIVE;
        }
        const locked: LockOutcome<AuthorizationCheckDirective> = await this.locks.runForConnection(
            parsed.data.connectionId,
            async (): Promise<AuthorizationCheckDirective> => this.runScheduledLocked(parsed.data, lastAttempt)
        );
        return locked.acquired ? locked.value : { retryAfterSeconds: LOCK_BUSY_RETRY_SECONDS, failure: null };
    }

    private async runScheduledLocked(request: AuthorizationCheckBody, lastAttempt: boolean): Promise<AuthorizationCheckDirective> {
        const identity: ConnectionIdentity | null = await this.resolveIdentity(request);
        if (identity === null) {
            return NO_DIRECTIVE;
        }
        return this.checkScheduledAs(identity.companyId, request, lastAttempt);
    }

    private async resolveIdentity(request: AuthorizationCheckBody): Promise<ConnectionIdentity | null> {
        const identity: ConnectionIdentity | null = await this.connections.findIdentityAcrossTenants(request.connectionId);
        if (identity === null) {
            this.logs.authorizationCheckSkipped(request.connectionId, 'connection_not_found');
            return null;
        }
        if (identity.companyId !== request.companyId) {
            this.logs.syncCompanyMismatch(request.connectionId);
            return null;
        }
        if (identity.provider !== MALVO_PROVIDER) {
            this.logs.authorizationCheckSkipped(request.connectionId, 'legacy_provider');
            return null;
        }
        return identity;
    }

    @AsCompany()
    private async checkScheduledAs(
        _companyId: string,
        request: AuthorizationCheckBody,
        lastAttempt: boolean
    ): Promise<AuthorizationCheckDirective> {
        const connection: BankConnection | null = await this.connections.find(request.connectionId);
        if (connection === null) {
            this.logs.authorizationCheckSkipped(request.connectionId, 'not_awaiting');
            return NO_DIRECTIVE;
        }
        const requestedAt: Date = new Date(request.authorizationRequestedAt);
        if (!sameTimestamp(connection.authorizationRequestedAt, requestedAt)) {
            this.logs.authorizationCheckSkipped(request.connectionId, 'stale_attempt');
            return NO_DIRECTIVE;
        }
        return this.handleMatchedScheduled(connection, requestedAt, request.final ? 'expire' : 'inspect', lastAttempt);
    }

    private async handleMatchedScheduled(
        connection: BankConnection,
        requestedAt: Date,
        mode: CheckMode,
        lastAttempt: boolean
    ): Promise<AuthorizationCheckDirective> {
        if (connection.status === CONNECTION_STATUSES.active) {
            const queued: boolean = await this.ensureInitialSync(connection, requestedAt);
            return queued ? NO_DIRECTIVE : { retryAfterSeconds: null, failure: new SyncQueueUnavailableError() };
        }
        if (connection.status !== CONNECTION_STATUSES.awaitingAuthorization) {
            this.logs.authorizationCheckSkipped(connection.id, 'not_awaiting');
            return NO_DIRECTIVE;
        }
        if (connection.externalItemId === null) {
            if (mode === 'expire') {
                await this.expireAwaiting(connection);
                return NO_DIRECTIVE;
            }
            this.logs.authorizationChecked(connection.id, 'awaiting_item', null);
            return NO_DIRECTIVE;
        }
        return this.pollScheduledItem(connection, connection.externalItemId, mode, lastAttempt);
    }

    private async expireAwaiting(
        connection: BankConnection,
        providerStatus: string | null = connection.providerStatus,
        alreadyFailed: boolean = false,
        error?: unknown
    ): Promise<BankConnection> {
        return (await this.expireAwaitingResult(connection, providerStatus, alreadyFailed, error)).connection;
    }

    private async expireAwaitingResult(
        connection: BankConnection,
        providerStatus: string | null = connection.providerStatus,
        alreadyFailed: boolean = false,
        error?: unknown
    ): Promise<OutcomeResult> {
        const committed: CommittedExpiration | null = await this.commitExpiration(connection, providerStatus);
        if (committed === null) {
            return this.unchangedOf(connection);
        }
        await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        if (committed.pending !== null) {
            await this.itemDeletion.executeExpiredLocked(committed.pending, alreadyFailed, error);
        }
        this.logs.authorizationChecked(connection.id, 'expired', providerStatus);
        return { connection: committed.expired, syncQueueFailed: false, outcome: 'settled' };
    }

    @UsingTransaction()
    private async commitExpiration(connection: BankConnection, providerStatus: string | null): Promise<CommittedExpiration | null> {
        const expired: BankConnection | null = await this.connections.expireIfAwaiting(
            connection.id,
            providerStatus,
            connection.authorizationRequestedAt
        );
        if (expired === null) {
            return null;
        }
        return { expired, pending: await this.itemDeletion.recordExpiredPending(expired) };
    }

    private async fetchItem(externalItemId: string): Promise<MalvoItem | null> {
        return this.authenticator.withSession(async (session: MalvoSession, client: MalvoClientPort): Promise<MalvoItem | null> =>
            client.getItem(session, externalItemId)
        );
    }

    private async pollScheduledItem(
        connection: BankConnection,
        externalItemId: string,
        mode: CheckMode,
        lastAttempt: boolean
    ): Promise<AuthorizationCheckDirective> {
        let item: MalvoItem | null;
        try {
            item = await this.fetchItem(externalItemId);
        } catch (error: unknown) {
            if (mode === 'expire' && lastAttempt) {
                await this.expireAwaiting(connection, connection.providerStatus, true, error);
            }
            return this.scheduledFailureOf(error, connection.id);
        }
        const result: OutcomeResult = await this.applyOutcome(connection, item, mode);
        return result.syncQueueFailed ? { retryAfterSeconds: null, failure: new SyncQueueUnavailableError() } : NO_DIRECTIVE;
    }

    private scheduledFailureOf(error: unknown, connectionId: string): AuthorizationCheckDirective {
        if (error instanceof MalvoAuthRejectedError) {
            this.logs.providerAuthFailed(connectionId);
            return { retryAfterSeconds: null, failure: error };
        }
        return { retryAfterSeconds: error instanceof MalvoUnavailableError ? error.retryAfterSeconds : null, failure: error };
    }

    private async fetchItemForHttp(connectionId: string, externalItemId: string): Promise<MalvoItem | null> {
        try {
            return await this.fetchItem(externalItemId);
        } catch (error: unknown) {
            if (error instanceof MalvoAuthRejectedError) {
                this.logs.providerAuthFailed(connectionId);
                throw new ProviderUnavailableError();
            }
            if (error instanceof MalvoUnavailableError) {
                throw new ProviderUnavailableError(error.retryAfterSeconds ?? undefined);
            }
            throw error;
        }
    }

    private async applyOutcome(connection: BankConnection, item: MalvoItem | null, mode: CheckMode): Promise<OutcomeResult> {
        if (item === null) {
            return this.finishRevoke(connection, false);
        }
        if (item.clientUserId !== connection.id) {
            return this.finishRevoke(connection, true);
        }
        const outcome: AuthorizationOutcome = authorizationOutcomeOf(item.status, item.executionStatus, mode === 'expire');
        if (outcome === 'authorized' || outcome === 'failed') {
            return this.settleOutcome(connection, item, outcome === 'authorized');
        }
        if (mode === 'expire') {
            return this.expireAwaitingResult(connection, item.status);
        }
        const refreshed: BankConnection | null = await this.connections.bindItem(connection.id, item, connection);
        if (refreshed === null) {
            return this.unchangedOf(connection);
        }
        this.logs.authorizationChecked(connection.id, 'awaiting', item.status);
        return { connection: refreshed, syncQueueFailed: false, outcome: 'still_awaiting' };
    }

    private async finishRevoke(connection: BankConnection, ownerMismatch: boolean): Promise<OutcomeResult> {
        const updated: BankConnection | null = await this.connections.revokeIfAwaiting(
            connection.id,
            connection.authorizationRequestedAt,
            ownerMismatch
        );
        if (updated === null) {
            return this.unchangedOf(connection);
        }
        await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        if (ownerMismatch) {
            this.logs.syncItemOwnerMismatch(connection.id);
        }
        if (!ownerMismatch) {
            this.logs.authorizationChecked(connection.id, 'revoked', null);
        }
        return { connection: updated, syncQueueFailed: false, outcome: 'revoked' };
    }

    private async settleOutcome(connection: BankConnection, item: MalvoItem, authorized: boolean): Promise<OutcomeResult> {
        const updated: BankConnection | null = await this.connections.applyAwaitingItem(connection.id, item, connection);
        if (updated === null) {
            return this.unchangedOf(connection);
        }
        if (authorized) {
            const queued: boolean = await this.queueInitialSync(connection, connection.authorizationRequestedAt);
            this.logs.authorizationChecked(connection.id, 'authorized', item.status);
            return { connection: updated, syncQueueFailed: !queued, outcome: 'settled' };
        }
        await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        this.logs.authorizationChecked(connection.id, 'failed', item.status);
        return { connection: updated, syncQueueFailed: false, outcome: 'settled' };
    }

    private async queueInitialSync(connection: BankConnection, requestedAt: Date | null): Promise<boolean> {
        const published: number = await this.syncPublisher.publishAll([connection.id], SYNC_TRIGGERS.initial, requestedAt);
        if (published > 0) {
            await this.checkPublisher.cancel(connection.id, requestedAt);
            return true;
        }
        return false;
    }

    private async unchangedOf(connection: BankConnection): Promise<OutcomeResult> {
        return {
            connection: (await this.connections.find(connection.id)) ?? connection,
            syncQueueFailed: false,
            outcome: 'unchanged'
        };
    }
}
