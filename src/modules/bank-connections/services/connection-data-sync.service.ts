import { Injectable } from '@nestjs/common';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import { BankConnection, EMPTY_SYNC_COUNTS, SyncCounts } from '../domain/bank-connections.types';
import { canAdvanceSyncWatermark, isInProgressItemStatus } from '../domain/connection-status';
import { errorNameOf } from '../domain/sync-failure';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError } from '../ports/malvo-client.errors';
import { MalvoClientPort, MalvoItem } from '../ports/malvo-client.port';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { LinkedAccounts, MalvoAccountSyncService } from './malvo-account-sync.service';
import { MalvoTransactionSyncService, TransactionSyncOutcome } from './malvo-transaction-sync.service';

export type DataPullOutcome = 'completed' | 'revoked' | 'owner_mismatch' | 'in_progress';

export interface DataPull {
    readonly outcome: DataPullOutcome;
    readonly providerStatus: string | null;
    readonly counts: SyncCounts;
    readonly succeededAccounts: number;
    readonly failedAccounts: number;
    readonly failure: unknown;
    readonly retryAfterSeconds: number | null;
}

const REVOKED_PULL: DataPull = {
    outcome: 'revoked',
    providerStatus: null,
    counts: EMPTY_SYNC_COUNTS,
    succeededAccounts: 0,
    failedAccounts: 0,
    failure: null,
    retryAfterSeconds: null
};

const OWNER_MISMATCH_PULL: DataPull = {
    outcome: 'owner_mismatch',
    providerStatus: null,
    counts: EMPTY_SYNC_COUNTS,
    succeededAccounts: 0,
    failedAccounts: 0,
    failure: null,
    retryAfterSeconds: null
};

function inProgressPull(providerStatus: string): DataPull {
    return {
        outcome: 'in_progress',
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
        private readonly logs: BankConnectionsLogService
    ) {}

    public async pull(connection: BankConnection, session: MalvoSession): Promise<DataPull> {
        const item: MalvoItem | null =
            connection.externalItemId === null ? null : await this.client.getItem(session, connection.externalItemId);
        if (item === null) {
            await this.connections.revoke(connection.id, connection.authorizationRequestedAt);
            return REVOKED_PULL;
        }
        if (item.clientUserId === null || item.clientUserId !== connection.id) {
            await this.connections.revokeOwnerMismatch(connection.id, connection.authorizationRequestedAt);
            this.logs.syncItemOwnerMismatch(connection.id);
            return OWNER_MISMATCH_PULL;
        }
        if (isInProgressItemStatus(item.status)) {
            await this.connections.applyItemIfStatusMatches(connection.id, item, connection);
            return inProgressPull(item.status);
        }
        return this.syncAccountsAndTransactions(connection, item, session);
    }

    private async syncAccountsAndTransactions(connection: BankConnection, item: MalvoItem, session: MalvoSession): Promise<DataPull> {
        let pull: DataPull;
        try {
            pull = await this.pullAccountsAndTransactions(connection, item, session);
        } catch (error: unknown) {
            if (!(error instanceof MalvoAuthRejectedError)) {
                await this.saveItemAfterError(connection, item);
            }
            throw error;
        }
        if (pull.failedAccounts > 0 && pull.succeededAccounts === 0) {
            await this.saveItemAfterError(connection, item);
            return pull;
        }
        await this.connections.applyItemIfStatusMatches(connection.id, item, connection);
        return pull;
    }

    private async saveItemAfterError(connection: BankConnection, item: MalvoItem): Promise<void> {
        try {
            await this.connections.applyItemIfStatusMatches(connection.id, item, connection);
        } catch (error: unknown) {
            this.logs.syncItemStateSaveFailed(connection.id, errorNameOf(error));
        }
    }

    private async pullAccountsAndTransactions(connection: BankConnection, item: MalvoItem, session: MalvoSession): Promise<DataPull> {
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
