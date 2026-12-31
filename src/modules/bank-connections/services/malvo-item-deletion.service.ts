import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import {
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
import { BankConnectionsLogService } from './bank-connections-log.service';
import { MalvoAuthenticatorService } from './malvo-authenticator.service';

export type DeleteOwnedItemOutcome = 'deleted' | 'not_found' | 'owner_mismatch' | 'cancelled';

export interface ItemDeletionDirective {
    readonly retryAfterSeconds: number | null;
    readonly failure: unknown;
}

const NO_DIRECTIVE: ItemDeletionDirective = { retryAfterSeconds: null, failure: null };
const MILLISECONDS: number = 1000;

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
        private readonly client: MalvoClientPort,
        private readonly publisher: QueuePublisherPort,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async deleteOwnedItem(
        connectionId: string,
        externalItemId: string,
        canProceed?: () => Promise<boolean>
    ): Promise<DeleteOwnedItemOutcome> {
        if (canProceed !== undefined && !(await canProceed())) {
            return 'cancelled';
        }
        return this.authenticator.withSession(async (session: MalvoSession): Promise<DeleteOwnedItemOutcome> =>
            this.deleteOwnedWithSession(session, connectionId, externalItemId, canProceed)
        );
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
            const outcome: DeleteOwnedItemOutcome = await this.attemptPending(row);
            await this.settle(row, outcome);
        } catch (error: unknown) {
            await this.recordInlineFailure(row, error);
        }
    }

    public async recordAndExecuteOrEnqueue(input: NewPendingItemDeletion): Promise<void> {
        const row: BankPendingItemDeletion = await this.pending.record(input);
        await this.executeOrEnqueue(row);
    }

    public async recordFailedAndEnqueue(input: NewPendingItemDeletion, error: unknown): Promise<void> {
        const row: BankPendingItemDeletion = await this.pending.record(input);
        await this.recordInlineFailure(row, error);
    }

    public async deleteExpiredIfNoHistory(connection: BankConnection, alreadyFailed: boolean = false, error?: unknown): Promise<void> {
        if (connection.externalItemId === null || (await this.connections.hasHistory(connection))) {
            return;
        }
        const input: NewPendingItemDeletion = expiredInputOf(connection, connection.externalItemId);
        if (alreadyFailed) {
            await this.recordFailedAndEnqueue(input, error);
            return;
        }
        await this.recordAndExecuteOrEnqueue(input);
    }

    public async recordExpiredWithoutHistory(connections: readonly BankConnection[]): Promise<number> {
        let recorded: number = 0;
        for (const connection of connections) {
            if (connection.externalItemId === null || (await this.hasHistoryFor(connection))) {
                continue;
            }
            await this.pending.record(expiredInputOf(connection, connection.externalItemId));
            recorded += 1;
        }
        return recorded;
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
        return this.processRow(row, lastAttempt);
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

    private async deleteOwnedWithSession(
        session: MalvoSession,
        connectionId: string,
        externalItemId: string,
        canProceed?: () => Promise<boolean>
    ): Promise<DeleteOwnedItemOutcome> {
        const item: MalvoItem | null = await this.client.getItem(session, externalItemId);
        if (item === null) {
            return 'not_found';
        }
        if (!sameExternalItemId(item.id, externalItemId) || item.clientUserId !== connectionId) {
            this.logs.itemDeletionOwnerMismatch(connectionId);
            return 'owner_mismatch';
        }
        if (canProceed !== undefined && !(await canProceed())) {
            return 'cancelled';
        }
        return this.deleteIgnoringNotFound(session, externalItemId);
    }

    private async deleteIgnoringNotFound(session: MalvoSession, externalItemId: string): Promise<DeleteOwnedItemOutcome> {
        try {
            await this.client.deleteItem(session, externalItemId);
            return 'deleted';
        } catch (error: unknown) {
            if (error instanceof MalvoNotFoundError) {
                return 'not_found';
            }
            throw error;
        }
    }

    private async processRow(row: BankPendingItemDeletion, lastAttempt: boolean): Promise<ItemDeletionDirective> {
        try {
            const outcome: DeleteOwnedItemOutcome = await this.attemptPending(row);
            await this.settle(row, outcome);
            return NO_DIRECTIVE;
        } catch (error: unknown) {
            return this.recordJobFailure(row, lastAttempt, error);
        }
    }

    private async attemptPending(row: BankPendingItemDeletion): Promise<DeleteOwnedItemOutcome> {
        return this.deleteOwnedItem(row.connectionId, row.externalItemId, this.canProceedFor(row));
    }

    private canProceedFor(row: BankPendingItemDeletion): (() => Promise<boolean>) | undefined {
        if (row.reason !== PENDING_DELETION_REASONS.expired) {
            return undefined;
        }
        return (): Promise<boolean> => this.isStillDeletableExpired(row);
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

    private async settle(row: BankPendingItemDeletion, outcome: DeleteOwnedItemOutcome): Promise<void> {
        if (outcome === 'cancelled' && row.reason === PENDING_DELETION_REASONS.expired) {
            await this.pending.resolveIfExpiredVersion(row.id, row.expectedAuthorizationRequestedAt);
            this.logs.itemDeletionSkipped(row.id, row.connectionId, 'stale_expiration');
            return;
        }
        await this.pending.resolve(row.id);
        if (outcome !== 'owner_mismatch') {
            this.logs.itemDeletionSettled(row.id, row.connectionId, row.reason, outcome);
        }
    }

    private async recordInlineFailure(row: BankPendingItemDeletion, error: unknown): Promise<void> {
        const attempts: number = row.attempts + 1;
        const failureReason: string = failureReasonOf(error);
        await this.pending.recordFailure(row.id, attempts, failureReason);
        if (error instanceof MalvoAuthRejectedError) {
            this.logs.providerAuthFailed(row.connectionId);
        }
        this.logs.itemDeletionRetryScheduled(row.id, row.connectionId, row.reason, attempts, failureReason, error);
        if (this.authenticator.enabled) {
            await this.enqueue(row.id, row.connectionId, retryDelayMsOf(error));
        }
    }

    private async recordJobFailure(row: BankPendingItemDeletion, lastAttempt: boolean, error: unknown): Promise<ItemDeletionDirective> {
        const attempts: number = row.attempts + 1;
        const failureReason: string = failureReasonOf(error);
        await this.pending.recordFailure(row.id, attempts, failureReason);
        if (lastAttempt) {
            this.logs.itemDeletionExhausted(row.id, row.connectionId, row.reason, attempts, failureReason, error);
            return this.failureDirectiveOf(error, row.connectionId);
        }
        this.logs.itemDeletionRetryScheduled(row.id, row.connectionId, row.reason, attempts, failureReason, error);
        return this.failureDirectiveOf(error, row.connectionId);
    }

    private failureDirectiveOf(error: unknown, connectionId: string): ItemDeletionDirective {
        if (error instanceof MalvoAuthRejectedError) {
            this.logs.providerAuthFailed(connectionId);
            return { retryAfterSeconds: null, failure: error };
        }
        if (error instanceof MalvoUnavailableError) {
            return { retryAfterSeconds: error.retryAfterSeconds, failure: error };
        }
        return { retryAfterSeconds: null, failure: error };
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
                retryFailed: true
            });
            return true;
        } catch (error: unknown) {
            this.logs.itemDeletionPublishFailed(pendingId, connectionId, error);
            return false;
        }
    }
}
