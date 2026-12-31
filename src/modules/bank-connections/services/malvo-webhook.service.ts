import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import { SyncQueueUnavailableError } from '../domain/bank-connections.errors';
import {
    BankConnection,
    CONNECTION_STATUSES,
    ConnectionIdentity,
    MALVO_PROVIDER,
    MALVO_WEBHOOK_EVENTS,
    MalvoWebhookEvent,
    SYNCABLE_CONNECTION_STATUSES
} from '../domain/bank-connections.types';
import { isAuthorizationExpired, isInProgressItemStatus } from '../domain/connection-status';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoNotFoundError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoClientPort, MalvoItem } from '../ports/malvo-client.port';
import { MalvoWebhookJobBody, malvoWebhookJobPayloadSchema } from '../validation/bank-connections.schemas';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { BankSyncPublisherService } from './bank-sync-publisher.service';
import { ConnectionCheckService, OutcomeResult } from './connection-check.service';
import { MalvoAuthenticatorService } from './malvo-authenticator.service';

export interface WebhookDirective {
    readonly retryAfterSeconds: number | null;
    readonly failure: unknown;
}

type DeleteOwnedResult = 'deleted' | 'owner_mismatch';

const NO_DIRECTIVE: WebhookDirective = { retryAfterSeconds: null, failure: null };
const UUID_SCHEMA: z.ZodString = z.string().uuid();
const SYNC_EVENTS: ReadonlySet<MalvoWebhookEvent> = new Set<MalvoWebhookEvent>([
    MALVO_WEBHOOK_EVENTS.itemCreated,
    MALVO_WEBHOOK_EVENTS.itemUpdated
]);
const ORPHAN_DELETABLE_STATUSES: ReadonlySet<string> = new Set<string>([
    CONNECTION_STATUSES.expired,
    CONNECTION_STATUSES.revoked,
    CONNECTION_STATUSES.disconnected
]);

function isSyncable(connection: BankConnection): boolean {
    return (SYNCABLE_CONNECTION_STATUSES as readonly string[]).includes(connection.status);
}

function isOrphanDeletable(connection: BankConnection): boolean {
    return connection.externalItemId === null && (connection.deletedAt !== null || ORPHAN_DELETABLE_STATUSES.has(connection.status));
}

function sameItemId(left: string, right: string): boolean {
    return left.toLowerCase() === right.toLowerCase();
}

function matchesExternalItem(connection: BankConnection | null, itemId: string): connection is BankConnection {
    const externalItemId: string | null = connection?.externalItemId ?? null;
    return externalItemId !== null && sameItemId(externalItemId, itemId);
}

@Injectable()
export class MalvoWebhookService {
    public constructor(
        private readonly connections: BankConnectionDomain,
        private readonly authenticator: MalvoAuthenticatorService,
        private readonly client: MalvoClientPort,
        private readonly checker: ConnectionCheckService,
        private readonly syncPublisher: BankSyncPublisherService,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async process(payload: unknown): Promise<WebhookDirective> {
        const parsed: z.SafeParseReturnType<unknown, MalvoWebhookJobBody> = malvoWebhookJobPayloadSchema.safeParse(payload);
        if (!parsed.success) {
            this.logs.webhookIgnored(null, null, 'invalid_payload');
            return NO_DIRECTIVE;
        }
        if (!this.authenticator.enabled) {
            this.logs.webhookIgnored(parsed.data.event, parsed.data.eventId, 'provider_disabled');
            return NO_DIRECTIVE;
        }
        return this.fetchAndHandle(parsed.data);
    }

    private async fetchAndHandle(request: MalvoWebhookJobBody): Promise<WebhookDirective> {
        let item: MalvoItem | null;
        try {
            item = await this.authenticator.withSession(async (session: MalvoSession): Promise<MalvoItem | null> =>
                this.client.getItem(session, request.itemId)
            );
        } catch (error: unknown) {
            return this.providerFailureOf(error, null);
        }
        if (item === null) {
            await this.handleMissingItem(request);
            return NO_DIRECTIVE;
        }
        return this.handleExistingItem(request, item);
    }

    private async handleMissingItem(request: MalvoWebhookJobBody): Promise<void> {
        const matches: ConnectionIdentity[] = await this.connections.findIdentitiesByExternalItemAcrossTenants(request.itemId);
        if (matches.length === 0) {
            this.logs.webhookIgnored(request.event, request.eventId, 'connection_not_found');
            return;
        }
        for (const identity of matches) {
            await this.revokeMissingAs(identity.companyId, identity.id, request);
        }
    }

    @AsCompany()
    private async revokeMissingAs(_companyId: string, connectionId: string, request: MalvoWebhookJobBody): Promise<void> {
        const connection: BankConnection | null = await this.connections.find(connectionId);
        if (!matchesExternalItem(connection, request.itemId)) {
            return;
        }
        if (connection.status === CONNECTION_STATUSES.revoked) {
            this.logs.webhookIgnored(request.event, request.eventId, 'already_revoked');
            return;
        }
        if (connection.status === CONNECTION_STATUSES.awaitingAuthorization) {
            await this.checker.settleAwaitingFromItem(connection, null);
            this.logs.webhookProcessed(request.event, request.eventId, connection.id, 'revoked');
            return;
        }
        const updated: BankConnection | null = await this.connections.revoke(connection.id, connection.authorizationRequestedAt);
        if (updated === null) {
            this.logs.webhookIgnored(request.event, request.eventId, 'stale_attempt');
            return;
        }
        this.logs.webhookProcessed(request.event, request.eventId, connection.id, 'revoked');
    }

    private async handleExistingItem(request: MalvoWebhookJobBody, item: MalvoItem): Promise<WebhookDirective> {
        if (!sameItemId(item.id, request.itemId) || item.clientUserId === null || !UUID_SCHEMA.safeParse(item.clientUserId).success) {
            this.logs.webhookIgnored(request.event, request.eventId, 'invalid_owner');
            return NO_DIRECTIVE;
        }
        if (request.event === MALVO_WEBHOOK_EVENTS.itemDeleted) {
            this.logs.webhookIgnored(request.event, request.eventId, 'item_still_exists');
            return NO_DIRECTIVE;
        }
        const identity: ConnectionIdentity | null = await this.connections.findIdentityWithDeletedAcrossTenants(item.clientUserId);
        if (identity === null) {
            this.logs.webhookIgnored(request.event, request.eventId, 'connection_not_found');
            return NO_DIRECTIVE;
        }
        if (identity.provider !== MALVO_PROVIDER) {
            this.logs.webhookIgnored(request.event, request.eventId, 'legacy_provider');
            return NO_DIRECTIVE;
        }
        return this.processAs(identity.companyId, identity.id, request, item);
    }

    @AsCompany()
    private async processAs(
        _companyId: string,
        connectionId: string,
        request: MalvoWebhookJobBody,
        item: MalvoItem
    ): Promise<WebhookDirective> {
        const connection: BankConnection | null = await this.connections.findIncludingDeleted(connectionId);
        if (connection === null) {
            this.logs.webhookIgnored(request.event, request.eventId, 'connection_not_found');
            return NO_DIRECTIVE;
        }
        return this.dispatchForConnection(connection, request, item);
    }

    private async dispatchForConnection(
        connection: BankConnection,
        request: MalvoWebhookJobBody,
        item: MalvoItem
    ): Promise<WebhookDirective> {
        if (connection.externalItemId !== null && !sameItemId(connection.externalItemId, item.id)) {
            this.logs.webhookIgnored(request.event, request.eventId, 'different_item');
            return NO_DIRECTIVE;
        }
        if (isOrphanDeletable(connection)) {
            return this.deleteOrphanItem(connection.id, request, item);
        }
        if (connection.deletedAt !== null) {
            this.logs.webhookIgnored(request.event, request.eventId, 'connection_deleted');
            return NO_DIRECTIVE;
        }
        if (connection.externalItemId === null) {
            return this.handleUnboundConnection(connection, request, item);
        }
        return this.handleBoundConnection(connection, request, item);
    }

    private async handleUnboundConnection(
        connection: BankConnection,
        request: MalvoWebhookJobBody,
        item: MalvoItem
    ): Promise<WebhookDirective> {
        if (connection.status !== CONNECTION_STATUSES.awaitingAuthorization) {
            this.logs.webhookIgnored(request.event, request.eventId, 'not_awaiting');
            return NO_DIRECTIVE;
        }
        if (isAuthorizationExpired(connection)) {
            return this.expireAndDeleteOrphan(connection, request, item);
        }
        const adopted: BankConnection | null = await this.connections.adoptItemIfAwaiting(connection.id, item, connection);
        if (adopted === null) {
            return this.recoverAdoptionRace(connection.id, request, item);
        }
        return this.settleAwaiting(adopted, request, item);
    }

    private async expireAndDeleteOrphan(
        connection: BankConnection,
        request: MalvoWebhookJobBody,
        item: MalvoItem
    ): Promise<WebhookDirective> {
        const expired: BankConnection | null = await this.connections.expireIfAwaitingWithoutItem(
            connection.id,
            connection.authorizationRequestedAt
        );
        if (expired === null) {
            return this.recoverAdoptionRace(connection.id, request, item);
        }
        await this.checker.cancelChecks(connection.id, connection.authorizationRequestedAt);
        return this.deleteOrphanItem(connection.id, request, item);
    }

    private async recoverAdoptionRace(connectionId: string, request: MalvoWebhookJobBody, item: MalvoItem): Promise<WebhookDirective> {
        const latest: BankConnection | null = await this.connections.findIncludingDeleted(connectionId);
        if (latest === null) {
            this.logs.webhookIgnored(request.event, request.eventId, 'connection_not_found');
            return NO_DIRECTIVE;
        }
        if (latest.externalItemId !== null && !sameItemId(latest.externalItemId, item.id)) {
            this.logs.webhookIgnored(request.event, request.eventId, 'different_item');
            return NO_DIRECTIVE;
        }
        if (isOrphanDeletable(latest)) {
            return this.deleteOrphanItem(latest.id, request, item);
        }
        if (latest.deletedAt === null && latest.externalItemId !== null) {
            return this.handleBoundConnection(latest, request, item);
        }
        this.logs.webhookIgnored(request.event, request.eventId, 'stale_attempt');
        return NO_DIRECTIVE;
    }

    private async handleBoundConnection(
        connection: BankConnection,
        request: MalvoWebhookJobBody,
        item: MalvoItem
    ): Promise<WebhookDirective> {
        if (connection.status === CONNECTION_STATUSES.awaitingAuthorization) {
            return this.settleAwaiting(connection, request, item);
        }
        if (SYNC_EVENTS.has(request.event)) {
            return this.requestWebhookSync(connection, request);
        }
        if (request.event === MALVO_WEBHOOK_EVENTS.itemError) {
            await this.applyErrorStatus(connection, request, item);
        }
        return NO_DIRECTIVE;
    }

    private async settleAwaiting(connection: BankConnection, request: MalvoWebhookJobBody, item: MalvoItem): Promise<WebhookDirective> {
        const result: OutcomeResult = await this.checker.settleAwaitingFromItem(connection, item);
        if (result.syncQueueFailed) {
            return { retryAfterSeconds: null, failure: new SyncQueueUnavailableError() };
        }
        this.logs.webhookProcessed(request.event, request.eventId, connection.id, 'authorization_settled');
        return NO_DIRECTIVE;
    }

    private async requestWebhookSync(connection: BankConnection, request: MalvoWebhookJobBody): Promise<WebhookDirective> {
        if (!isSyncable(connection)) {
            this.logs.webhookIgnored(request.event, request.eventId, 'not_syncable');
            return NO_DIRECTIVE;
        }
        const published: boolean = await this.syncPublisher.publishForWebhook(connection.id, connection.companyId, request.eventId);
        if (!published) {
            return { retryAfterSeconds: null, failure: new SyncQueueUnavailableError() };
        }
        this.logs.webhookProcessed(request.event, request.eventId, connection.id, 'sync_queued');
        return NO_DIRECTIVE;
    }

    private async applyErrorStatus(connection: BankConnection, request: MalvoWebhookJobBody, item: MalvoItem): Promise<void> {
        if (!isSyncable(connection)) {
            this.logs.webhookIgnored(request.event, request.eventId, 'not_syncable');
            return;
        }
        if (isInProgressItemStatus(item.status)) {
            this.logs.webhookIgnored(request.event, request.eventId, 'item_in_progress');
            return;
        }
        const updated: BankConnection | null = await this.connections.applyItemIfStatusMatches(connection.id, item, connection);
        if (updated === null) {
            this.logs.webhookIgnored(request.event, request.eventId, 'stale_attempt');
            return;
        }
        this.logs.webhookProcessed(request.event, request.eventId, connection.id, 'status_updated');
    }

    private async deleteOrphanItem(connectionId: string, request: MalvoWebhookJobBody, item: MalvoItem): Promise<WebhookDirective> {
        if (item.clientUserId !== connectionId) {
            this.logs.syncItemOwnerMismatch(connectionId);
            return NO_DIRECTIVE;
        }
        try {
            const result: DeleteOwnedResult = await this.authenticator.withSession(
                async (session: MalvoSession): Promise<DeleteOwnedResult> => this.deleteOwnedItem(session, connectionId, item.id)
            );
            if (result === 'deleted') {
                this.logs.webhookProcessed(request.event, request.eventId, connectionId, 'orphan_deleted');
            }
            return NO_DIRECTIVE;
        } catch (error: unknown) {
            this.logs.webhookOrphanDeleteFailed(request.event, request.eventId, connectionId, error);
            return this.providerFailureOf(error, connectionId);
        }
    }

    private async deleteOwnedItem(session: MalvoSession, connectionId: string, itemId: string): Promise<DeleteOwnedResult> {
        const fresh: MalvoItem | null = await this.client.getItem(session, itemId);
        if (fresh === null) {
            return 'deleted';
        }
        if (fresh.clientUserId !== connectionId) {
            this.logs.syncItemOwnerMismatch(connectionId);
            return 'owner_mismatch';
        }
        await this.deleteItemIgnoringNotFound(session, itemId);
        return 'deleted';
    }

    private async deleteItemIgnoringNotFound(session: MalvoSession, itemId: string): Promise<void> {
        try {
            await this.client.deleteItem(session, itemId);
        } catch (error: unknown) {
            if (error instanceof MalvoNotFoundError) {
                return;
            }
            throw error;
        }
    }

    private providerFailureOf(error: unknown, connectionId: string | null): WebhookDirective {
        if (error instanceof MalvoAuthRejectedError) {
            this.logs.providerAuthFailed(connectionId);
            return { retryAfterSeconds: null, failure: error };
        }
        if (error instanceof MalvoUnavailableError) {
            return { retryAfterSeconds: error.retryAfterSeconds, failure: error };
        }
        return { retryAfterSeconds: null, failure: error };
    }
}
