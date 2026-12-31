import { Injectable } from '@nestjs/common';
import { BankPendingItemDeletionsRepository } from '../repositories/bank-pending-item-deletions.repository';
import { BankPendingItemDeletion, NewPendingItemDeletion } from './bank-connections.types';

@Injectable()
export class PendingItemDeletionDomain {
    public constructor(private readonly pending: BankPendingItemDeletionsRepository) {}

    public async record(input: NewPendingItemDeletion): Promise<BankPendingItemDeletion> {
        return this.pending.record(input);
    }

    public async find(id: string): Promise<BankPendingItemDeletion | null> {
        return this.pending.findById(id);
    }

    public async listForRetry(limit: number): Promise<BankPendingItemDeletion[]> {
        return this.pending.listForRetry(limit);
    }

    public async recordFailure(
        id: string,
        attempts: number,
        failureReason: string,
        at: Date = new Date()
    ): Promise<BankPendingItemDeletion | null> {
        return this.pending.recordFailure(id, attempts, failureReason, at);
    }

    public async resolve(id: string): Promise<void> {
        await this.pending.resolve(id);
    }

    public async resolveByPair(connectionId: string, externalItemId: string): Promise<void> {
        await this.pending.resolveByPair(connectionId, externalItemId);
    }

    public async resolveIfExpiredVersion(id: string, expectedAuthorizationRequestedAt: Date | null): Promise<void> {
        await this.pending.resolveIfExpiredVersion(id, expectedAuthorizationRequestedAt);
    }
}
