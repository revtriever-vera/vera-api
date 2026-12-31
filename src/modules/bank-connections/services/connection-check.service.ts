import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import { ProviderDisabledError, ProviderUnavailableError } from '../domain/bank-connections.errors';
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
import { BankConnectionReaderService } from './bank-connection-reader.service';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { BankSyncPublisherService } from './bank-sync-publisher.service';
import { MalvoAuthenticatorService } from './malvo-authenticator.service';

export interface AuthorizationCheckDirective {
    readonly retryAfterSeconds: number | null;
    readonly failure: unknown;
}

type CheckMode = 'inspect' | 'expire';

const NO_DIRECTIVE: AuthorizationCheckDirective = { retryAfterSeconds: null, failure: null };

@Injectable()
export class ConnectionCheckService {
    public constructor(
        private readonly reader: BankConnectionReaderService,
        private readonly connections: BankConnectionDomain,
        private readonly authenticator: MalvoAuthenticatorService,
        private readonly client: MalvoClientPort,
        private readonly syncPublisher: BankSyncPublisherService,
        private readonly checkPublisher: AuthorizationCheckPublisherService,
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
        if (isAuthorizationExpired(connection)) {
            return this.expireAwaiting(connection);
        }
        if (connection.externalItemId === null) {
            return connection;
        }
        const item: MalvoItem | null = await this.fetchItemForHttp(connection.id, connection.externalItemId);
        return this.applyOutcome(connection, item, 'inspect');
    }

    public async cancelChecks(connectionId: string, requestedAt: Date | null): Promise<void> {
        await this.checkPublisher.cancel(connectionId, requestedAt);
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
        const identity: ConnectionIdentity | null = await this.reader.findByIdAcrossTenants(request.connectionId);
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
            await this.retryInitialSyncIfPending(connection, requestedAt);
            return NO_DIRECTIVE;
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

    private async retryInitialSyncIfPending(connection: BankConnection, requestedAt: Date): Promise<void> {
        if (connection.lastSuccessAt !== null && connection.lastSuccessAt.getTime() >= requestedAt.getTime()) {
            await this.checkPublisher.cancel(connection.id, requestedAt);
            return;
        }
        const published: number = await this.syncPublisher.publishAll([connection.id], SYNC_TRIGGERS.initial, requestedAt);
        if (published > 0) {
            await this.checkPublisher.cancel(connection.id, requestedAt);
            this.logs.authorizationChecked(connection.id, 'initial_sync_queued', connection.providerStatus);
        }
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
        try {
            const item: MalvoItem | null = await this.authenticator.withSession(async (session: MalvoSession): Promise<MalvoItem | null> =>
                this.client.getItem(session, externalItemId)
            );
            await this.applyOutcome(connection, item, mode);
            return NO_DIRECTIVE;
        } catch (error: unknown) {
            if (mode === 'expire' && lastAttempt) {
                await this.connections.expireIfAwaiting(connection.id, connection.providerStatus, connection.authorizationRequestedAt);
                this.logs.authorizationChecked(connection.id, 'expired', connection.providerStatus);
            }
            return this.scheduledFailureOf(error, connection.id);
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

    private async applyOutcome(connection: BankConnection, item: MalvoItem | null, mode: CheckMode): Promise<BankConnection> {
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

    private async revokeMissing(connection: BankConnection): Promise<BankConnection> {
        const updated: BankConnection | null = await this.connections.revokeIfAwaiting(connection.id, connection.authorizationRequestedAt);
        await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        this.logs.authorizationChecked(connection.id, 'revoked', null);
        return updated ?? (await this.connections.find(connection.id)) ?? connection;
    }

    private async revokeOwnerMismatch(connection: BankConnection): Promise<BankConnection> {
        const updated: BankConnection | null = await this.connections.revokeOwnerMismatchIfAwaiting(
            connection.id,
            connection.authorizationRequestedAt
        );
        await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        this.logs.syncItemOwnerMismatch(connection.id);
        return updated ?? (await this.connections.find(connection.id)) ?? connection;
    }

    private async completeAuthorized(connection: BankConnection, item: MalvoItem): Promise<BankConnection> {
        const updated: BankConnection | null = await this.connections.applyAwaitingItem(
            connection.id,
            item,
            connection,
            statusOfItem(item.status)
        );
        if (updated === null) {
            return (await this.connections.find(connection.id)) ?? connection;
        }
        await this.queueInitialSync(connection);
        this.logs.authorizationChecked(connection.id, 'authorized', item.status);
        return updated;
    }

    private async queueInitialSync(connection: BankConnection): Promise<void> {
        const published: number = await this.syncPublisher.publishAll(
            [connection.id],
            SYNC_TRIGGERS.initial,
            connection.authorizationRequestedAt
        );
        if (published > 0) {
            await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        }
    }

    private async completeFailed(connection: BankConnection, item: MalvoItem): Promise<BankConnection> {
        const updated: BankConnection | null = await this.connections.applyAwaitingItem(
            connection.id,
            item,
            connection,
            statusOfItem(item.status)
        );
        if (updated === null) {
            return (await this.connections.find(connection.id)) ?? connection;
        }
        await this.checkPublisher.cancel(connection.id, connection.authorizationRequestedAt);
        this.logs.authorizationChecked(connection.id, 'failed', item.status);
        return updated;
    }

    private async settleStillAwaiting(connection: BankConnection, item: MalvoItem, mode: CheckMode): Promise<BankConnection> {
        if (mode === 'expire') {
            const expired: BankConnection | null = await this.connections.expireIfAwaiting(
                connection.id,
                item.status,
                connection.authorizationRequestedAt
            );
            this.logs.authorizationChecked(connection.id, 'expired', item.status);
            return expired ?? (await this.connections.find(connection.id)) ?? connection;
        }
        const refreshed: BankConnection | null = await this.connections.bindItem(connection.id, item, connection);
        this.logs.authorizationChecked(connection.id, 'awaiting', item.status);
        return refreshed ?? connection;
    }
}
