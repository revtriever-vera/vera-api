import { Injectable } from '@nestjs/common';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import { ItemNotFoundError, SyncInProgressError, SyncQueueUnavailableError } from '../domain/bank-connections.errors';
import { BankConnection, SYNC_TRIGGERS, SYNCABLE_CONNECTION_STATUSES } from '../domain/bank-connections.types';
import { SyncRunDomain } from '../domain/sync-run.domain';
import { BankSyncPublisherService } from '../services/bank-sync-publisher.service';
import { MalvoAvailabilityService } from '../services/malvo-availability.service';

function isSyncable(connection: BankConnection): boolean {
    return (SYNCABLE_CONNECTION_STATUSES as readonly string[]).includes(connection.status);
}

@Injectable()
export class ManualSyncApplication {
    public constructor(
        private readonly availability: MalvoAvailabilityService,
        private readonly connections: BankConnectionDomain,
        private readonly runs: SyncRunDomain,
        private readonly publisher: BankSyncPublisherService
    ) {}

    public async syncOne(id: string): Promise<{ queued: true }> {
        this.availability.assertEnabled();
        const connection: BankConnection = await this.connections.require(id);
        if (!isSyncable(connection)) {
            throw new ItemNotFoundError(id);
        }
        if ((await this.runs.runningConnectionIds([id])).has(id)) {
            throw new SyncInProgressError(id);
        }
        if ((await this.publisher.publishAll([id], SYNC_TRIGGERS.manual)) === 0) {
            throw new SyncQueueUnavailableError();
        }
        return { queued: true };
    }

    public async syncAll(): Promise<{ queued: number }> {
        this.availability.assertEnabled();
        const syncable: BankConnection[] = await this.connections.listSyncable();
        const running: Set<string> = await this.runs.runningConnectionIds(
            syncable.map((connection: BankConnection): string => connection.id)
        );
        const ids: string[] = syncable
            .map((connection: BankConnection): string => connection.id)
            .filter((id: string): boolean => !running.has(id));
        const queued: number = await this.publisher.publishAll(ids, SYNC_TRIGGERS.manual);
        if (ids.length > 0 && queued === 0) {
            throw new SyncQueueUnavailableError();
        }
        return { queued };
    }
}
