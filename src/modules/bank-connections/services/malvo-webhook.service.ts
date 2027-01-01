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
    PENDING_DELETION_REASONS,
    SYNCABLE_CONNECTION_STATUSES
} from '../domain/bank-connections.types';
import { isAuthorizationExpired, isInProgressItemStatus, matchesExternalItem, sameExternalItemId } from '../domain/connection-status';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoClientPort, MalvoItem } from '../ports/malvo-client.port';
import { MalvoWebhookJobBody, malvoWebhookJobPayloadSchema } from '../validation/bank-connections.schemas';
import { BankConnectionLockService, LockOutcome } from './bank-connection-lock.service';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { BankSyncPublisherService } from './bank-sync-publisher.service';
import { ConnectionCheckService, OutcomeResult, SettleOutcome } from './connection-check.service';
import { MalvoAuthenticatorService } from './malvo-authenticator.service';
import { DeleteOwnedItemOutcome, MalvoItemDeletionService } from './malvo-item-deletion.service';

export interface WebhookDirective {
    readonly retryAfterSeconds: number | null;
    readonly failure: unknown;
}

type ItemRead = { readonly ok: true; readonly item: MalvoItem | null } | { readonly ok: false; readonly directive: WebhookDirective };

type OwnedItemRead =
    { readonly status: 'owned'; readonly item: MalvoItem } | { readonly status: 'done'; readonly directive: WebhookDirective };

const NO_DIRECTIVE: WebhookDirective = { retryAfterSeconds: null, failure: null };
const LOCK_BUSY_RETRY_SECONDS: number = 10;
const LOCK_BUSY_DIRECTIVE: WebhookDirective = { retryAfterSeconds: LOCK_BUSY_RETRY_SECONDS, failure: null };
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

function isOwnedItem(item: MalvoItem, expectedItemId: string, connectionId: string): boolean {
    return sameExternalItemId(item.id, expectedItemId) && item.clientUserId === connectionId;
}

function hasValidOwner(item: MalvoItem, expectedItemId: string): item is MalvoItem & { readonly clientUserId: string } {
    return sameExternalItemId(item.id, expectedItemId) && item.clientUserId !== null && UUID_SCHEMA.safeParse(item.clientUserId).success;
}

function isPendingDirective(directive: WebhookDirective): boolean {
    return directive.retryAfterSeconds !== null || directive.failure !== null;
}

@Injectable()
export class MalvoWebhookService {
    public constructor(
        private readonly connections: BankConnectionDomain,
        private readonly authenticator: MalvoAuthenticatorService,
        private readonly checker: ConnectionCheckService,
        private readonly syncPublisher: BankSyncPublisherService,
        private readonly itemDeletion: MalvoItemDeletionService,
        private readonly locks: BankConnectionLockService,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async process(payload: unknown): Promise<WebhookDirective> {
        const parsed: z.SafeParseReturnType<unknown, MalvoWebhookJobBody> = malvoWebhookJobPayloadSchema.safeParse(payload);
        if (!parsed.success) {
            this.logs.webhookIgnored(null, null, 'invalid_payload');
            return NO_DIRECTIVE;
        }
        if (this.authenticator.driver !== 'live') {
            const reason: string = this.authenticator.enabled ? 'driver_not_live' : 'provider_disabled';
            this.logs.webhookIgnored(parsed.data.event, parsed.data.eventId, reason);
            return NO_DIRECTIVE;
        }
        return this.fetchAndHandle(parsed.data);
    }

    private async readItem(itemId: string, connectionId: string | null): Promise<ItemRead> {
        try {
            const item: MalvoItem | null = await this.authenticator.withSession(
                async (session: MalvoSession, client: MalvoClientPort): Promise<MalvoItem | null> => client.getItem(session, itemId)
            );
            return { ok: true, item };
        } catch (error: unknown) {
            return { ok: false, directive: this.providerFailureOf(error, connectionId) };
        }
    }

    private async fetchAndHandle(request: MalvoWebhookJobBody): Promise<WebhookDirective> {
        const first: ItemRead = await this.readItem(request.itemId, null);
        if (!first.ok) {
            return first.directive;
        }
        if (first.item === null) {
            return this.handleMissingItem(request);
        }
        return this.handleExistingItem(request, first.item);
    }

    private async runLocked(connectionId: string, work: () => Promise<WebhookDirective>): Promise<WebhookDirective> {
        const locked: LockOutcome<WebhookDirective> = await this.locks.runForConnection(connectionId, work);
        return locked.acquired ? locked.value : LOCK_BUSY_DIRECTIVE;
    }

    private async handleMissingItem(request: MalvoWebhookJobBody): Promise<WebhookDirective> {
        const matches: ConnectionIdentity[] = await this.connections.findIdentitiesByExternalItemAcrossTenants(request.itemId);
        if (matches.length === 0) {
            this.logs.webhookIgnored(request.event, request.eventId, 'connection_not_found');
            return NO_DIRECTIVE;
        }
        for (const identity of matches) {
            const directive: WebhookDirective = await this.runLocked(identity.id, async (): Promise<WebhookDirective> =>
                this.revokeMissingAs(identity.companyId, identity.id, request)
            );
            if (isPendingDirective(directive)) {
                return directive;
            }
        }
        return NO_DIRECTIVE;
    }

    @AsCompany()
    private async revokeMissingAs(_companyId: string, connectionId: string, request: MalvoWebhookJobBody): Promise<WebhookDirective> {
        const connection: BankConnection | null = await this.connections.find(connectionId);
        if (!matchesExternalItem(connection, request.itemId)) {
            this.logs.webhookIgnored(request.event, request.eventId, 'stale_attempt');
            return NO_DIRECTIVE;
        }
        if (connection.status === CONNECTION_STATUSES.revoked) {
            this.logs.webhookIgnored(request.event, request.eventId, 'already_revoked');
            return NO_DIRECTIVE;
        }
        const reloaded: ItemRead = await this.readItem(request.itemId, connection.id);
        if (!reloaded.ok) {
            return reloaded.directive;
        }
        if (reloaded.item !== null) {
            this.logs.webhookIgnored(request.event, request.eventId, 'item_still_exists');
            return NO_DIRECTIVE;
        }
        await this.revokeBoundMissing(connection, request);
        return NO_DIRECTIVE;
    }

    private async revokeBoundMissing(connection: BankConnection, request: MalvoWebhookJobBody): Promise<void> {
        if (connection.status === CONNECTION_STATUSES.revoked) {
            this.logs.webhookIgnored(request.event, request.eventId, 'already_revoked');
            return;
        }
        if (await this.connections.isExpiredWithoutHistory(connection)) {
            this.logs.webhookIgnored(request.event, request.eventId, 'expired_without_history');
            return;
        }
        if (connection.status === CONNECTION_STATUSES.awaitingAuthorization) {
            const result: OutcomeResult = await this.checker.settleAwaitingFromItem(connection, null);
            this.logRevokeOutcome(connection.id, request, result.outcome === 'revoked');
            return;
        }
        const updated: BankConnection | null = await this.connections.revoke(connection.id, connection.authorizationRequestedAt);
        this.logRevokeOutcome(connection.id, request, updated !== null);
    }

    private logRevokeOutcome(connectionId: string, request: MalvoWebhookJobBody, revoked: boolean): void {
        if (!revoked) {
            this.logs.webhookIgnored(request.event, request.eventId, 'stale_attempt');
            return;
        }
        this.logs.webhookProcessed(request.event, request.eventId, connectionId, 'revoked');
    }

    private async handleExistingItem(request: MalvoWebhookJobBody, item: MalvoItem): Promise<WebhookDirective> {
        if (!hasValidOwner(item, request.itemId)) {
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
        return this.runLocked(identity.id, async (): Promise<WebhookDirective> =>
            this.processAs(identity.companyId, identity.id, request, item)
        );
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
            return this.queueRemovedConnection(connectionId, request, item);
        }
        return this.reloadAndDispatch(connection, request);
    }

    private async reloadAndDispatch(connection: BankConnection, request: MalvoWebhookJobBody): Promise<WebhookDirective> {
        if (connection.externalItemId !== null && !sameExternalItemId(connection.externalItemId, request.itemId)) {
            this.logs.webhookIgnored(request.event, request.eventId, 'different_item');
            return NO_DIRECTIVE;
        }
        if (connection.deletedAt !== null && connection.externalItemId !== null) {
            this.logs.webhookIgnored(request.event, request.eventId, 'connection_deleted');
            return NO_DIRECTIVE;
        }
        const owned: OwnedItemRead = await this.readOwnedItem(connection, request);
        if (owned.status === 'done') {
            return owned.directive;
        }
        return this.dispatchForConnection(connection, request, owned.item);
    }

    private async readOwnedItem(connection: BankConnection, request: MalvoWebhookJobBody): Promise<OwnedItemRead> {
        const reloaded: ItemRead = await this.readItem(request.itemId, connection.id);
        if (!reloaded.ok) {
            return { status: 'done', directive: reloaded.directive };
        }
        if (reloaded.item === null) {
            await this.handleDisappearedItem(connection, request);
            return { status: 'done', directive: NO_DIRECTIVE };
        }
        if (!isOwnedItem(reloaded.item, request.itemId, connection.id)) {
            this.logs.syncItemOwnerMismatch(connection.id);
            this.logs.webhookIgnored(request.event, request.eventId, 'invalid_owner');
            return { status: 'done', directive: NO_DIRECTIVE };
        }
        return { status: 'owned', item: reloaded.item };
    }

    private async handleDisappearedItem(connection: BankConnection, request: MalvoWebhookJobBody): Promise<void> {
        if (connection.deletedAt === null && matchesExternalItem(connection, request.itemId)) {
            await this.revokeBoundMissing(connection, request);
            return;
        }
        this.logs.webhookIgnored(request.event, request.eventId, 'item_not_found');
    }

    private async dispatchForConnection(
        connection: BankConnection,
        request: MalvoWebhookJobBody,
        item: MalvoItem
    ): Promise<WebhookDirective> {
        if (isOrphanDeletable(connection)) {
            return this.deleteOrphanItem(connection.id, request, item);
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
            return this.retryOrQueueRemovedConnection(connection.id, request, item);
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
            return this.retryOrQueueRemovedConnection(connection.id, request, item);
        }
        await this.checker.cancelChecks(connection.id, connection.authorizationRequestedAt);
        return this.deleteOrphanItem(connection.id, request, item);
    }

    private async retryOrQueueRemovedConnection(
        connectionId: string,
        request: MalvoWebhookJobBody,
        item: MalvoItem
    ): Promise<WebhookDirective> {
        if ((await this.connections.findIncludingDeleted(connectionId)) !== null) {
            return LOCK_BUSY_DIRECTIVE;
        }
        return this.queueRemovedConnection(connectionId, request, item);
    }

    private async queueRemovedConnection(connectionId: string, request: MalvoWebhookJobBody, item: MalvoItem): Promise<WebhookDirective> {
        await this.itemDeletion.recordAndEnqueueForAccountDeletion(connectionId, item.id);
        this.logs.webhookProcessed(request.event, request.eventId, connectionId, 'orphan_queued');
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
        this.logSettleOutcome(connection.id, request, result.outcome);
        return NO_DIRECTIVE;
    }

    private logSettleOutcome(connectionId: string, request: MalvoWebhookJobBody, outcome: SettleOutcome): void {
        if (outcome === 'unchanged') {
            this.logs.webhookIgnored(request.event, request.eventId, 'stale_attempt');
            return;
        }
        if (outcome === 'still_awaiting') {
            this.logs.webhookProcessed(request.event, request.eventId, connectionId, 'still_awaiting');
            return;
        }
        const label: string = outcome === 'revoked' ? 'revoked' : 'authorization_settled';
        this.logs.webhookProcessed(request.event, request.eventId, connectionId, label);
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
        try {
            const outcome: DeleteOwnedItemOutcome = await this.itemDeletion.deleteOwnedItem(connectionId, item.id);
            await this.itemDeletion.resolveByPair(connectionId, item.id);
            if (outcome === 'owner_mismatch') {
                this.logs.webhookIgnored(request.event, request.eventId, 'invalid_owner');
                return NO_DIRECTIVE;
            }
            this.logs.webhookProcessed(request.event, request.eventId, connectionId, 'orphan_deleted');
            return NO_DIRECTIVE;
        } catch (error: unknown) {
            return this.handleOrphanDeleteFailure(connectionId, request, item.id, error);
        }
    }

    private async handleOrphanDeleteFailure(
        connectionId: string,
        request: MalvoWebhookJobBody,
        externalItemId: string,
        error: unknown
    ): Promise<WebhookDirective> {
        this.logs.webhookOrphanDeleteFailed(request.event, request.eventId, connectionId, error);
        await this.itemDeletion.recordFailedAndEnqueue(
            {
                connectionId,
                externalItemId,
                reason: PENDING_DELETION_REASONS.orphan,
                expectedAuthorizationRequestedAt: null
            },
            error
        );
        return this.providerFailureOf(error, connectionId);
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
