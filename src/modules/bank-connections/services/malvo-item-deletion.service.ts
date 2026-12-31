import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import {
    ACCOUNT_DELETION_ENQUEUE_DELAY_MS,
    BankConnection,
    BankPendingItemDeletion,
    CONNECTION_STATUSES,
    ITEM_DELETION_ATTEMPTS,
    ITEM_DELETION_BACKOFF_MS,
    ItemDeletionPayload,
    NewPendingItemDeletion,
    PENDING_DELETION_BATCH,
    PENDING_DELETION_REASONS
} from '../domain/bank-connections.types';
import { matchesExternalItem, sameExternalItemId, sameTimestamp } from '../domain/connection-status';
import { PendingItemDeletionDomain } from '../domain/pending-item-deletion.domain';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoNotFoundError, MalvoRequestRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoClientPort, MalvoItem } from '../ports/malvo-client.port';
import { ItemDeletionJobBody, itemDeletionPayloadSchema } from '../validation/bank-connections.schemas';
import { BankConnectionLockService, LockOutcome } from './bank-connection-lock.service';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { MalvoAuthenticatorService } from './malvo-authenticator.service';

export type DeleteOwnedItemOutcome = 'deleted' | 'not_found' | 'owner_mismatch';

export interface ItemDeletionDirective {
    readonly retryAfterSeconds: number | null;
    readonly failure: unknown;
}

const NO_DIRECTIVE: ItemDeletionDirective = { retryAfterSeconds: null, failure: null };
const LOCK_BUSY_RETRY_SECONDS: number = 10;
const MILLISECONDS: number = 1000;
const LOCK_BUSY_DELAY_MS: number = LOCK_BUSY_RETRY_SECONDS * MILLISECONDS;
const LOCK_BUSY_DIRECTIVE: ItemDeletionDirective = { retryAfterSeconds: LOCK_BUSY_RETRY_SECONDS, failure: null };

export function itemDeletionJobId(pendingId: string): string {
    return `bank-item-delete-${pendingId}`;
}

function failureReasonOf(error: unknown): string {
    if (error instanceof MalvoAuthRejectedError) {
        return 'provider_auth_failed';
    }
    if (error instanceof MalvoUnavailableError) {
        return error.reason === 'rate_limited' ? 'rate_limited' : 'provider_unavailable';
    }
    if (error instanceof MalvoRequestRejectedError) {
        return 'request_rejected';
    }
    return 'unexpected';
}

function retryDelayMsOf(error: unknown): number {
    if (error instanceof MalvoUnavailableError && error.retryAfterSeconds !== null) {
        return Math.max(0, error.retryAfterSeconds) * MILLISECONDS;
    }
    return ITEM_DELETION_BACKOFF_MS;
}

function expiredInputOf(connection: BankConnection, externalItemId: string): NewPendingItemDeletion {
    return {
        connectionId: connection.id,
        externalItemId,
        reason: PENDING_DELETION_REASONS.expired,
        expectedAuthorizationRequestedAt: connection.authorizationRequestedAt
    };
}

function isLiveConnection(connection: BankConnection | null): connection is BankConnection {
    return connection?.deletedAt === null;
}

@Injectable()
export class MalvoItemDeletionService {
    public constructor(
        private readonly pending: PendingItemDeletionDomain,
        private readonly connections: BankConnectionDomain,
        private readonly authenticator: MalvoAuthenticatorService,
        private readonly publisher: QueuePublisherPort,
        private readonly locks: BankConnectionLockService,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async deleteOwnedItem(connectionId: string, externalItemId: string): Promise<DeleteOwnedItemOutcome> {
        return this.authenticator.withSession(async (session: MalvoSession, client: MalvoClientPort): Promise<DeleteOwnedItemOutcome> =>
            this.deleteOwnedWithSession(session, client, connectionId, externalItemId)
        );
    }

    public async recordAndEnqueueForAccountDeletion(connectionId: string, externalItemId: string): Promise<void> {
        const row: BankPendingItemDeletion = await this.pending.record({
            connectionId,
            externalItemId,
            reason: PENDING_DELETION_REASONS.accountDeleted,
            expectedAuthorizationRequestedAt: null
        });
        if (!this.authenticator.enabled) {
            this.logs.itemDeletionSkipped(row.id, row.connectionId, 'provider_disabled');
            return;
        }
        await this.enqueue(row.id, row.connectionId, ACCOUNT_DELETION_ENQUEUE_DELAY_MS);
    }

    public async recordPending(input: NewPendingItemDeletion): Promise<BankPendingItemDeletion> {
        return this.pending.record(input);
    }

    public async resolveByPair(connectionId: string, externalItemId: string): Promise<void> {
        await this.pending.resolveByPair(connectionId, externalItemId);
    }

    public async executeOrEnqueue(row: BankPendingItemDeletion): Promise<void> {
        if (!this.authenticator.enabled) {
            this.logs.itemDeletionSkipped(row.id, row.connectionId, 'provider_disabled');
            return;
        }
        try {
            const locked: LockOutcome<void> = await this.locks.runForConnection(row.connectionId, async (): Promise<void> => {
                await this.executeFreshInline(row.id);
            });
            if (!locked.acquired) {
                await this.enqueue(row.id, row.connectionId, LOCK_BUSY_DELAY_MS);
            }
        } catch (error: unknown) {
            await this.recordInlineFailure(row, error);
        }
    }

    public async recordAndExecuteLocked(input: NewPendingItemDeletion): Promise<void> {
        await this.executeLocked(await this.pending.record(input));
    }

    public async recordFailedAndEnqueue(input: NewPendingItemDeletion, error: unknown): Promise<void> {
        const row: BankPendingItemDeletion = await this.pending.record(input);
        await this.recordInlineFailure(row, error);
    }

    public async recordExpiredPending(connection: BankConnection): Promise<BankPendingItemDeletion | null> {
        if (connection.externalItemId === null || (await this.connections.hasHistory(connection))) {
            return null;
        }
        return this.pending.record(expiredInputOf(connection, connection.externalItemId));
    }

    public async executeExpiredLocked(row: BankPendingItemDeletion, alreadyFailed: boolean = false, error?: unknown): Promise<void> {
        if (alreadyFailed) {
            await this.recordInlineFailure(row, error);
            return;
        }
        await this.executeLocked(row);
    }

    public async handlePendingJob(payload: unknown, lastAttempt: boolean = false): Promise<ItemDeletionDirective> {
        const parsed: z.SafeParseReturnType<unknown, ItemDeletionJobBody> = itemDeletionPayloadSchema.safeParse(payload);
        if (!parsed.success) {
            this.logs.itemDeletionInvalidPayload();
            return NO_DIRECTIVE;
        }
        if (!this.authenticator.enabled) {
            this.logs.itemDeletionSkipped(parsed.data.pendingId, null, 'provider_disabled');
            return NO_DIRECTIVE;
        }
        const row: BankPendingItemDeletion | null = await this.pending.find(parsed.data.pendingId);
        if (row === null) {
            return NO_DIRECTIVE;
        }
        const locked: LockOutcome<ItemDeletionDirective> = await this.locks.runForConnection(
            row.connectionId,
            async (): Promise<ItemDeletionDirective> => this.processLocked(row.id, lastAttempt)
        );
        return locked.acquired ? locked.value : LOCK_BUSY_DIRECTIVE;
    }

    public async resumePending(): Promise<number> {
        if (!this.authenticator.enabled) {
            return 0;
        }
        const rows: BankPendingItemDeletion[] = await this.pending.listForRetry(PENDING_DELETION_BATCH);
        let queued: number = 0;
        for (const row of rows) {
            if (await this.enqueue(row.id, row.connectionId, 0)) {
                queued += 1;
            }
        }
        if (queued > 0) {
            this.logs.itemDeletionResumed(queued);
        }
        return queued;
    }

    private async executeLocked(row: BankPendingItemDeletion): Promise<void> {
        if (!this.authenticator.enabled) {
            this.logs.itemDeletionSkipped(row.id, row.connectionId, 'provider_disabled');
            return;
        }
        await this.attemptOrRecordInline(row);
    }

    private async executeFreshInline(pendingId: string): Promise<void> {
        const current: BankPendingItemDeletion | null = await this.pending.find(pendingId);
        if (current !== null) {
            await this.attemptOrRecordInline(current);
        }
    }

    private async attemptOrRecordInline(row: BankPendingItemDeletion): Promise<void> {
        try {
            await this.executeLockedRow(row);
        } catch (error: unknown) {
            await this.recordInlineFailure(row, error);
        }
    }

    private async processLocked(pendingId: string, lastAttempt: boolean): Promise<ItemDeletionDirective> {
        const row: BankPendingItemDeletion | null = await this.pending.find(pendingId);
        if (row === null) {
            return NO_DIRECTIVE;
        }
        try {
            await this.executeLockedRow(row);
            return NO_DIRECTIVE;
        } catch (error: unknown) {
            return this.recordJobFailure(row, lastAttempt, error);
        }
    }

    private async executeLockedRow(row: BankPendingItemDeletion): Promise<void> {
        if (row.reason === PENDING_DELETION_REASONS.expired && !(await this.isStillDeletableExpired(row))) {
            await this.pending.resolveIfExpiredVersion(row.id, row.expectedAuthorizationRequestedAt);
            this.logs.itemDeletionSkipped(row.id, row.connectionId, 'stale_expiration');
            return;
        }
        const outcome: DeleteOwnedItemOutcome = await this.deleteOwnedItem(row.connectionId, row.externalItemId);
        await this.pending.resolve(row.id);
        if (outcome !== 'owner_mismatch') {
            this.logs.itemDeletionSettled(row.id, row.connectionId, row.reason, outcome);
        }
    }

    private async deleteOwnedWithSession(
        session: MalvoSession,
        client: MalvoClientPort,
        connectionId: string,
        externalItemId: string
    ): Promise<DeleteOwnedItemOutcome> {
        const item: MalvoItem | null = await client.getItem(session, externalItemId);
        if (item === null) {
            return 'not_found';
        }
        if (!sameExternalItemId(item.id, externalItemId) || item.clientUserId !== connectionId) {
            this.logs.itemDeletionOwnerMismatch(connectionId);
            return 'owner_mismatch';
        }
        return this.deleteIgnoringNotFound(session, client, externalItemId);
    }

    private async deleteIgnoringNotFound(
        session: MalvoSession,
        client: MalvoClientPort,
        externalItemId: string
    ): Promise<DeleteOwnedItemOutcome> {
        try {
            await client.deleteItem(session, externalItemId);
            return 'deleted';
        } catch (error: unknown) {
            if (error instanceof MalvoNotFoundError) {
                return 'not_found';
            }
            throw error;
        }
    }

    private async isStillDeletableExpired(row: BankPendingItemDeletion): Promise<boolean> {
        const current: BankConnection | null = await this.connections.findIncludingDeletedAcrossTenants(row.connectionId);
        if (!isLiveConnection(current)) {
            return true;
        }
        if (
            current.status !== CONNECTION_STATUSES.expired ||
            !sameTimestamp(current.authorizationRequestedAt, row.expectedAuthorizationRequestedAt) ||
            !matchesExternalItem(current, row.externalItemId)
        ) {
            return false;
        }
        return !(await this.hasHistoryFor(current));
    }

    private async hasHistoryFor(connection: BankConnection): Promise<boolean> {
        if (connection.lastSuccessAt !== null) {
            return true;
        }
        return this.hasHistoryInCompany(connection.companyId, connection);
    }

    @AsCompany()
    private async hasHistoryInCompany(_companyId: string, connection: BankConnection): Promise<boolean> {
        return this.connections.hasHistory(connection);
    }

    private async recordInlineFailure(row: BankPendingItemDeletion, error: unknown): Promise<void> {
        await this.recordAttemptFailure(row, false, error);
        if (this.authenticator.enabled) {
            await this.enqueue(row.id, row.connectionId, retryDelayMsOf(error));
        }
    }

    private async recordJobFailure(row: BankPendingItemDeletion, lastAttempt: boolean, error: unknown): Promise<ItemDeletionDirective> {
        await this.recordAttemptFailure(row, lastAttempt, error);
        return { retryAfterSeconds: error instanceof MalvoUnavailableError ? error.retryAfterSeconds : null, failure: error };
    }

    private async recordAttemptFailure(row: BankPendingItemDeletion, lastAttempt: boolean, error: unknown): Promise<void> {
        const attempts: number = row.attempts + 1;
        const failureReason: string = failureReasonOf(error);
        await this.pending.recordFailure(row.id, attempts, failureReason);
        if (error instanceof MalvoAuthRejectedError) {
            this.logs.providerAuthFailed(row.connectionId);
        }
        if (lastAttempt) {
            this.logs.itemDeletionExhausted(row.id, row.connectionId, row.reason, attempts, failureReason, error);
            return;
        }
        this.logs.itemDeletionRetryScheduled(row.id, row.connectionId, row.reason, attempts, failureReason, error);
    }

    private async enqueue(pendingId: string, connectionId: string, delayMs: number): Promise<boolean> {
        const payload: ItemDeletionPayload = { pendingId };
        try {
            await this.publisher.publish(QUEUES.bankConnections, MESSAGE_TYPES.bankConnectionsItemDeletionRequested, payload, {
                jobId: itemDeletionJobId(pendingId),
                delayMs: delayMs > 0 ? delayMs : undefined,
                attempts: ITEM_DELETION_ATTEMPTS,
                backoffDelayMs: ITEM_DELETION_BACKOFF_MS,
                replaceExisting: false,
                retryFailed: true,
                ephemeral: true
            });
            return true;
        } catch (error: unknown) {
            this.logs.itemDeletionPublishFailed(pendingId, connectionId, error);
            return false;
        }
    }
}
