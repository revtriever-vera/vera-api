import { Injectable } from '@nestjs/common';
import { DatabaseClient } from '../../../core/database/database.client';
import { BareGlobalRepository } from '../../../core/database/repositories/bare-global.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import {
    BankPendingItemDeletion,
    NewPendingItemDeletion,
    PENDING_DELETION_REASONS,
    PendingDeletionReason
} from '../domain/bank-connections.types';

interface NewPendingRow {
    readonly id: string;
    readonly connectionId: string;
    readonly externalItemId: string;
    readonly reason: PendingDeletionReason;
    readonly expectedAuthorizationRequestedAt: Date | null;
}

function newRowOf(input: NewPendingItemDeletion): NewPendingRow {
    return {
        id: IdUtil.newId(),
        connectionId: input.connectionId,
        externalItemId: input.externalItemId,
        reason: input.reason,
        expectedAuthorizationRequestedAt: input.expectedAuthorizationRequestedAt
    };
}

@Injectable()
export class BankPendingItemDeletionsRepository extends BareGlobalRepository<'BankPendingItemDeletions'> {
    public constructor(database: DatabaseClient) {
        super(database, 'BankPendingItemDeletions');
    }

    public async record(input: NewPendingItemDeletion): Promise<BankPendingItemDeletion> {
        if (input.reason === PENDING_DELETION_REASONS.expired) {
            return this.recordExpired(input);
        }
        return this.insertBuilder()
            .values(newRowOf(input))
            .onConflict((conflict) =>
                conflict
                    .columns(['connectionId', 'externalItemId'])
                    .doUpdateSet({ reason: input.reason, expectedAuthorizationRequestedAt: null, updatedAt: new Date() })
            )
            .returningAll()
            .executeTakeFirstOrThrow();
    }

    public async findByPair(connectionId: string, externalItemId: string): Promise<BankPendingItemDeletion | null> {
        return this.findOne({ connectionId, externalItemId });
    }

    public async listForRetry(limit: number): Promise<BankPendingItemDeletion[]> {
        return this.selectScoped()
            .selectAll()
            .orderBy('lastAttemptAt', (order) => order.asc().nullsFirst())
            .orderBy('createdAt', 'asc')
            .limit(limit)
            .execute();
    }

    public async recordFailure(id: string, attempts: number, failureReason: string, at: Date): Promise<BankPendingItemDeletion | null> {
        return this.updateRow(id, { attempts, lastAttemptAt: at, lastFailureReason: failureReason });
    }

    public async resolve(id: string): Promise<void> {
        await this.hardDeleteWhere({ id }, 1);
    }

    public async resolveByPair(connectionId: string, externalItemId: string): Promise<void> {
        await this.hardDeleteWhere({ connectionId, externalItemId }, 1);
    }

    public async resolveIfExpiredVersion(id: string, expectedAuthorizationRequestedAt: Date | null): Promise<void> {
        await this.hardDeleteWhere({ id, reason: PENDING_DELETION_REASONS.expired, expectedAuthorizationRequestedAt }, 1);
    }

    private async recordExpired(input: NewPendingItemDeletion): Promise<BankPendingItemDeletion> {
        const inserted: BankPendingItemDeletion | undefined = await this.upsertExpired(input);
        if (inserted !== undefined) {
            return inserted;
        }
        const existing: BankPendingItemDeletion | null = await this.findByPair(input.connectionId, input.externalItemId);
        if (existing !== null) {
            return existing;
        }
        return this.insertBuilder()
            .values(newRowOf(input))
            .onConflict((conflict) => conflict.columns(['connectionId', 'externalItemId']).doUpdateSet({ updatedAt: new Date() }))
            .returningAll()
            .executeTakeFirstOrThrow();
    }

    private async upsertExpired(input: NewPendingItemDeletion): Promise<BankPendingItemDeletion | undefined> {
        const patch: { expectedAuthorizationRequestedAt: Date | null; updatedAt: Date } = {
            expectedAuthorizationRequestedAt: input.expectedAuthorizationRequestedAt,
            updatedAt: new Date()
        };
        return this.insertBuilder()
            .values(newRowOf(input))
            .onConflict((conflict) =>
                conflict
                    .columns(['connectionId', 'externalItemId'])
                    .doUpdateSet(patch)
                    .where('BankPendingItemDeletions.reason', '=', PENDING_DELETION_REASONS.expired)
            )
            .returningAll()
            .executeTakeFirst();
    }
}
