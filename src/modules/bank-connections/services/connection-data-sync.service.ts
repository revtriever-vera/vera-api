import { Injectable } from '@nestjs/common';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import { BankConnection, EMPTY_SYNC_COUNTS, SyncCounts } from '../domain/bank-connections.types';
import { canAdvanceSyncWatermark, isInProgressItemStatus } from '../domain/connection-status';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoClientPort, MalvoItem } from '../ports/malvo-client.port';
import { BankConnectionLockService, LockOutcome } from './bank-connection-lock.service';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { LinkedAccounts, MalvoAccountSyncService } from './malvo-account-sync.service';
import { MalvoTransactionSyncService, TransactionSyncOutcome } from './malvo-transaction-sync.service';

export type DataPullOutcome = 'completed' | 'revoked' | 'owner_mismatch' | 'in_progress' | 'interrupted';

export interface DataPull {
    readonly outcome: DataPullOutcome;
    readonly providerStatus: string | null;
    readonly counts: SyncCounts;
    readonly succeededAccounts: number;
    readonly failedAccounts: number;
    readonly failure: unknown;
    readonly retryAfterSeconds: number | null;
}

export type ItemInspection = { readonly kind: 'done'; readonly pull: DataPull } | { readonly kind: 'ready'; readonly item: MalvoItem };

function emptyPull(outcome: DataPullOutcome, providerStatus: string | null = null): DataPull {
    return {
        outcome,
        providerStatus,
        counts: EMPTY_SYNC_COUNTS,
        succeededAccounts: 0,
        failedAccounts: 0,
        failure: null,
        retryAfterSeconds: null
    };
}

function projectedConnection(connection: BankConnection, item: MalvoItem): BankConnection {
    return {
        ...connection,
        connectorName: item.connectorName ?? connection.connectorName,
        institutionLogoUrl: item.institutionLogoUrl ?? connection.institutionLogoUrl
    };
}

@Injectable()
export class ConnectionDataSyncService {
    public constructor(
        private readonly client: MalvoClientPort,
        private readonly connections: BankConnectionDomain,
        private readonly accountSync: MalvoAccountSyncService,
        private readonly transactionSync: MalvoTransactionSyncService,
        private readonly timezone: CompanyTimezoneService,
        private readonly locks: BankConnectionLockService,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async withConnectionLock<T>(connectionId: string, work: () => Promise<T>): Promise<LockOutcome<T>> {
        return this.locks.runForConnection(connectionId, work);
    }

    public async inspect(connection: BankConnection, session: MalvoSession): Promise<ItemInspection> {
        const item: MalvoItem | null =
            connection.externalItemId === null ? null : await this.client.getItem(session, connection.externalItemId);
        if (item === null) {
            await this.connections.revoke(connection.id, connection.authorizationRequestedAt);
            return { kind: 'done', pull: emptyPull('revoked') };
        }
        if (item.clientUserId === null || item.clientUserId !== connection.id) {
            await this.connections.revokeOwnerMismatch(connection.id, connection.authorizationRequestedAt);
            this.logs.syncItemOwnerMismatch(connection.id);
            return { kind: 'done', pull: emptyPull('owner_mismatch') };
        }
        const saved: BankConnection | null = await this.connections.applyItemIfStatusMatches(connection.id, item, connection);
        if (saved === null) {
            return { kind: 'done', pull: emptyPull('interrupted') };
        }
        if (isInProgressItemStatus(item.status)) {
            return { kind: 'done', pull: emptyPull('in_progress', item.status) };
        }
        return { kind: 'ready', item };
    }

    public async collect(connection: BankConnection, item: MalvoItem, session: MalvoSession): Promise<DataPull> {
        const linked: LinkedAccounts = await this.accountSync.sync(projectedConnection(connection, item), session);
        const data: TransactionSyncOutcome = await this.transactionSync.syncAccounts(
            session,
            linked.linked,
            await this.timezone.todayInCompany(),
            connection.id,
            canAdvanceSyncWatermark(item.status, item.executionStatus)
        );
        return {
            outcome: 'completed',
            providerStatus: item.status,
            counts: { ...data.counts, accounts: linked.linked.length },
            succeededAccounts: data.succeeded,
            failedAccounts: linked.failed + data.failed,
            failure: data.failure ?? linked.failure,
            retryAfterSeconds: data.retryAfterSeconds
        };
    }
}
