import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import { ProviderDisabledError, ProviderUnavailableError, SyncQueueUnavailableError } from '../domain/bank-connections.errors';
import { BankConnection, CONNECTION_STATUSES, ConnectionIdentity, MALVO_PROVIDER, SYNC_TRIGGERS } from '../domain/bank-connections.types';
import {
    AuthorizationOutcome,
    authorizationOutcomeOf,
    isAuthorizationExpired,
    sameTimestamp,
    statusOfItem
} from '../domain/connection-status';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoClientPort, MalvoItem } from '../ports/malvo-client.port';
import { AuthorizationCheckBody, authorizationCheckPayloadSchema } from '../validation/bank-connections.schemas';
import { AuthorizationCheckPublisherService } from './authorization-check-publisher.service';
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

const NO_DIRECTIVE: AuthorizationCheckDirective = { retryAfterSeconds: null, failure: null };

@Injectable()
export class ConnectionCheckService {
    public constructor(
        private readonly connections: BankConnectionDomain,
        private readonly authenticator: MalvoAuthenticatorService,
        private readonly client: MalvoClientPort,
        private readonly syncPublisher: BankSyncPublisherService,
        private readonly checkPublisher: AuthorizationCheckPublisherService,
        private readonly itemDeletion: MalvoItemDeletionService,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async checkOne(connectionId: string): Promise<BankConnection> {
        if (!this.authenticator.enabled) {
            throw new ProviderDisabledError();
        }
        const connection: BankConnection = await this.connections.require(connectionId);
        if (connection.status !== CONNECTION_STATUSES.awaitingAuthorization) {
            return connection;
        }
        const overdue: boolean = isAuthorizationExpired(connection);
        if (connection.externalItemId === null) {
            return overdue ? this.expireAwaiting(connection) : connection;
        }
        const item: MalvoItem | null = await this.fetchItemForHttp(connection.id, connection.externalItemId);
        const result: OutcomeResult = await this.applyOutcome(connection, item, overdue ? 'expire' : 'inspect');
        return result.connection;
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
        const identity: ConnectionIdentity | null = await this.resolveIdentity(parsed.data);
        if (identity === null) {
            return NO_DIRECTIVE;
        }
        return this.checkScheduledAs(identity.companyId, parsed.data, lastAttempt);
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
            return this.retryInitialSyncIfPending(connection, requestedAt);
        }
        if (connection.status !== CONNECTION_STATUSES.awaitingAuthorization) {
            this.logs.authorizationCheckSkipped(connection.id, 'not_awaiting');
            return NO_DIRECTIVE;
        }
        if (connection.externalItemId === null) {
            await this.settleMissingItem(connection, mode);
            return NO_DIRECTIVE;
        }
        return this.pollScheduledItem(connection, connection.externalItemId, mode, lastAttempt);
    }

    private async retryInitialSyncIfPending(connection: BankConnection, requestedAt: Date): Promise<AuthorizationCheckDirective> {
        if (connection.lastSuccessAt !== null && connection.lastSuccessAt.getTime() >= requestedAt.getTime()) {
            await this.checkPublisher.cancel(connection.id, requestedAt);
            return NO_DIRECTIVE;
        }
        const published: number = await this.syncPublisher.publishAll([connection.id], SYNC_TRIGGERS.initial, requestedAt);
        if (published === 0) {
            return { retryAfterSeconds: null, failure: new SyncQueueUnavailableError() };
        }
        await this.checkPublisher.cancel(connection.id, requestedAt);
        this.logs.authorizationChecked(connection.id, 'initial_sync_queued', connection.providerStatus);
        return NO_DIRECTIVE;
    }

    private async expireAwaiting(connection: BankConnection): Promise<BankConnection> {
        const expired: BankConnection | null = await this.connections.expireIfAwaiting(
            connection.id,
            connection.providerStatus,
            connection.authorizationRequestedAt
        );
        await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        this.logs.authorizationChecked(connection.id, 'expired', connection.providerStatus);
        return expired ?? (await this.connections.find(connection.id)) ?? connection;
    }

    private async settleMissingItem(connection: BankConnection, mode: CheckMode): Promise<void> {
        if (mode !== 'expire') {
            this.logs.authorizationChecked(connection.id, 'awaiting_item', null);
            return;
        }
        await this.connections.expireIfAwaiting(connection.id, connection.providerStatus, connection.authorizationRequestedAt);
        this.logs.authorizationChecked(connection.id, 'expired', connection.providerStatus);
    }

    private async pollScheduledItem(
        connection: BankConnection,
        externalItemId: string,
        mode: CheckMode,
        lastAttempt: boolean
    ): Promise<AuthorizationCheckDirective> {
        let item: MalvoItem | null;
        try {
            item = await this.authenticator.withSession(async (session: MalvoSession): Promise<MalvoItem | null> =>
                this.client.getItem(session, externalItemId)
            );
        } catch (error: unknown) {
            if (mode === 'expire' && lastAttempt) {
                await this.expireOnLastFailure(connection, error);
            }
            return this.scheduledFailureOf(error, connection.id);
        }
        const result: OutcomeResult = await this.applyOutcome(connection, item, mode);
        return result.syncQueueFailed ? { retryAfterSeconds: null, failure: new SyncQueueUnavailableError() } : NO_DIRECTIVE;
    }

    private async expireOnLastFailure(connection: BankConnection, error: unknown): Promise<void> {
        const expired: BankConnection | null = await this.connections.expireIfAwaiting(
            connection.id,
            connection.providerStatus,
            connection.authorizationRequestedAt
        );
        this.logs.authorizationChecked(connection.id, 'expired', connection.providerStatus);
        if (expired !== null) {
            await this.itemDeletion.deleteExpiredIfNoHistory(expired, true, error);
        }
    }

    private scheduledFailureOf(error: unknown, connectionId: string): AuthorizationCheckDirective {
        if (error instanceof MalvoAuthRejectedError) {
            this.logs.providerAuthFailed(connectionId);
            return { retryAfterSeconds: null, failure: error };
        }
        if (error instanceof MalvoUnavailableError) {
            return { retryAfterSeconds: error.retryAfterSeconds, failure: error };
        }
        return { retryAfterSeconds: null, failure: error };
    }

    private async fetchItemForHttp(connectionId: string, externalItemId: string): Promise<MalvoItem | null> {
        try {
            return await this.authenticator.withSession(async (session: MalvoSession): Promise<MalvoItem | null> =>
                this.client.getItem(session, externalItemId)
            );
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
            return this.revokeMissing(connection);
        }
        if (item.clientUserId === null || item.clientUserId !== connection.id) {
            return this.revokeOwnerMismatch(connection);
        }
        const outcome: AuthorizationOutcome = authorizationOutcomeOf(item.status, item.executionStatus, mode === 'expire');
        if (outcome === 'authorized') {
            return this.completeAuthorized(connection, item);
        }
        if (outcome === 'failed') {
            return this.completeFailed(connection, item);
        }
        return this.settleStillAwaiting(connection, item, mode);
    }

    private async revokeMissing(connection: BankConnection): Promise<OutcomeResult> {
        const updated: BankConnection | null = await this.connections.revokeIfAwaiting(connection.id, connection.authorizationRequestedAt);
        if (updated === null) {
            return this.unchangedOf(connection);
        }
        await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        this.logs.authorizationChecked(connection.id, 'revoked', null);
        return { connection: updated, syncQueueFailed: false, outcome: 'revoked' };
    }

    private async revokeOwnerMismatch(connection: BankConnection): Promise<OutcomeResult> {
        const updated: BankConnection | null = await this.connections.revokeOwnerMismatchIfAwaiting(
            connection.id,
            connection.authorizationRequestedAt
        );
        if (updated === null) {
            return this.unchangedOf(connection);
        }
        await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        this.logs.syncItemOwnerMismatch(connection.id);
        return { connection: updated, syncQueueFailed: false, outcome: 'revoked' };
    }

    private async completeAuthorized(connection: BankConnection, item: MalvoItem): Promise<OutcomeResult> {
        const updated: BankConnection | null = await this.connections.applyAwaitingItem(
            connection.id,
            item,
            connection,
            statusOfItem(item.status)
        );
        if (updated === null) {
            return this.unchangedOf(connection);
        }
        const queued: boolean = await this.queueInitialSync(connection);
        this.logs.authorizationChecked(connection.id, 'authorized', item.status);
        return { connection: updated, syncQueueFailed: !queued, outcome: 'settled' };
    }

    private async queueInitialSync(connection: BankConnection): Promise<boolean> {
        const published: number = await this.syncPublisher.publishAll(
            [connection.id],
            SYNC_TRIGGERS.initial,
            connection.authorizationRequestedAt
        );
        if (published > 0) {
            await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
            return true;
        }
        return false;
    }

    private async completeFailed(connection: BankConnection, item: MalvoItem): Promise<OutcomeResult> {
        const updated: BankConnection | null = await this.connections.applyAwaitingItem(
            connection.id,
            item,
            connection,
            statusOfItem(item.status)
        );
        if (updated === null) {
            return this.unchangedOf(connection);
        }
        await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        this.logs.authorizationChecked(connection.id, 'failed', item.status);
        return { connection: updated, syncQueueFailed: false, outcome: 'settled' };
    }

    private async settleStillAwaiting(connection: BankConnection, item: MalvoItem, mode: CheckMode): Promise<OutcomeResult> {
        if (mode === 'expire') {
            return this.expireAwaitingItem(connection, item.status);
        }
        const refreshed: BankConnection | null = await this.connections.bindItem(connection.id, item, connection);
        if (refreshed === null) {
            return this.unchangedOf(connection);
        }
        this.logs.authorizationChecked(connection.id, 'awaiting', item.status);
        return { connection: refreshed, syncQueueFailed: false, outcome: 'still_awaiting' };
    }

    private async expireAwaitingItem(connection: BankConnection, providerStatus: string): Promise<OutcomeResult> {
        const expired: BankConnection | null = await this.connections.expireIfAwaiting(
            connection.id,
            providerStatus,
            connection.authorizationRequestedAt
        );
        if (expired === null) {
            return this.unchangedOf(connection);
        }
        await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        this.logs.authorizationChecked(connection.id, 'expired', providerStatus);
        await this.itemDeletion.deleteExpiredIfNoHistory(expired);
        return { connection: expired, syncQueueFailed: false, outcome: 'settled' };
    }

    private async unchangedOf(connection: BankConnection): Promise<OutcomeResult> {
        return {
            connection: (await this.connections.find(connection.id)) ?? connection,
            syncQueueFailed: false,
            outcome: 'unchanged'
        };
    }
}
