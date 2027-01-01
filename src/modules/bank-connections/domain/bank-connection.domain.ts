import { Injectable } from '@nestjs/common';
import { isUniqueViolationError } from '../../../core/database/database.errors';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { DateUtil } from '../../../shared/utils/date.util';
import { MalvoItem } from '../ports/malvo-client.port';
import { BankConnectionAccountsRepository } from '../repositories/bank-connection-accounts.repository';
import { BankConnectionsRepository } from '../repositories/bank-connections.repository';
import { BankSyncRunsRepository } from '../repositories/bank-sync-runs.repository';
import { ConnectionCreationInProgressError, ConnectionNotFoundError } from './bank-connections.errors';
import {
    AWAITING_CONNECTION_UNIQUE_CONSTRAINT,
    BankConnection,
    BankConnectionAccount,
    BankSyncRun,
    CONNECTION_STATUSES,
    ConnectionDetails,
    ConnectionIdentity,
    ConnectionStatePatch,
    NewAwaitingConnection,
    RECENT_RUN_MINUTES,
    StaleAwaitingConnection,
    StatusCount
} from './bank-connections.types';
import { EXPIRED, OWNER_MISMATCH_REVOKED, REVOKED, statusOfItem } from './connection-status';

export interface Disconnection {
    readonly connections: readonly BankConnection[];
    readonly accountIds: readonly string[];
}

export interface PreparedAwaitingConnection {
    readonly connection: BankConnection;
    readonly replaced: BankConnection | null;
}

function metadataPatchOf(item: MalvoItem, current: BankConnection): ConnectionStatePatch {
    return {
        providerStatus: item.status,
        connectorName: item.connectorName ?? current.connectorName,
        institutionLogoUrl: item.institutionLogoUrl ?? current.institutionLogoUrl,
        consentExpiresAt: item.consentExpiresAt ?? current.consentExpiresAt
    };
}

function groupByConnection(links: readonly BankConnectionAccount[]): Map<string, BankConnectionAccount[]> {
    const grouped: Map<string, BankConnectionAccount[]> = new Map<string, BankConnectionAccount[]>();
    for (const link of links) {
        grouped.set(link.connectionId, [...(grouped.get(link.connectionId) ?? []), link]);
    }
    return grouped;
}

@Injectable()
export class BankConnectionDomain {
    public constructor(
        private readonly connections: BankConnectionsRepository,
        private readonly links: BankConnectionAccountsRepository,
        private readonly runs: BankSyncRunsRepository
    ) {}

    public async listDetails(): Promise<ConnectionDetails[]> {
        return this.detailsOf(await this.connections.listAll());
    }

    public async detailsOf(connections: readonly BankConnection[]): Promise<ConnectionDetails[]> {
        const ids: string[] = connections.map((connection: BankConnection): string => connection.id);
        const links: Map<string, BankConnectionAccount[]> = groupByConnection(await this.links.listByConnections(ids));
        const runs: Map<string, BankSyncRun> = new Map<string, BankSyncRun>(
            (await this.runs.latestByConnections(ids)).map((run: BankSyncRun): [string, BankSyncRun] => [run.connectionId, run])
        );
        return connections.map((connection: BankConnection): ConnectionDetails => ({
            connection,
            links: links.get(connection.id) ?? [],
            lastRun: runs.get(connection.id) ?? null
        }));
    }

    public async disconnect(id: string): Promise<Disconnection> {
        const disconnected: BankConnection | null = await this.connections.disconnectOne(id);
        if (disconnected === null) {
            throw new ConnectionNotFoundError(id);
        }
        return this.unlinkAfter([disconnected]);
    }

    public async find(id: string): Promise<BankConnection | null> {
        return this.connections.findById(id);
    }

    public async findIncludingDeleted(id: string): Promise<BankConnection | null> {
        return this.connections.findByIdIncludingDeleted(id);
    }

    public async lockAllIncludingDeleted(): Promise<BankConnection[]> {
        return this.connections.lockAllIncludingDeleted();
    }

    public async require(id: string): Promise<BankConnection> {
        const connection: BankConnection | null = await this.connections.findById(id);
        if (connection === null) {
            throw new ConnectionNotFoundError(id);
        }
        return connection;
    }

    public async listSyncable(): Promise<BankConnection[]> {
        return this.connections.listSyncable();
    }

    public async findAwaitingByConnector(connectorId: number): Promise<BankConnection | null> {
        return this.connections.findAwaitingByConnector(connectorId);
    }

    public async hasHistory(connection: Pick<BankConnection, 'id' | 'lastSuccessAt'>): Promise<boolean> {
        if (connection.lastSuccessAt !== null) {
            return true;
        }
        const links: BankConnectionAccount[] = await this.links.listByConnections([connection.id]);
        return links.length > 0;
    }

    public async isExpiredWithoutHistory(connection: Pick<BankConnection, 'id' | 'status' | 'lastSuccessAt'>): Promise<boolean> {
        return connection.status === CONNECTION_STATUSES.expired && !(await this.hasHistory(connection));
    }

    public async hasRunningSync(id: string, since: Date, now: Date = new Date()): Promise<boolean> {
        const floor: Date = DateUtil.addMinutes(now, -RECENT_RUN_MINUTES);
        const effectiveSince: Date = since.getTime() > floor.getTime() ? since : floor;
        const running: BankSyncRun[] = await this.runs.findRunningSince([id], effectiveSince);
        return running.length > 0;
    }

    @UsingTransaction()
    public async prepareAwaiting(
        input: NewAwaitingConnection,
        replacing: BankConnection | null = null
    ): Promise<PreparedAwaitingConnection> {
        const replaced: BankConnection | null = await this.replaceExpected(replacing, input.connectorId);
        const connection: BankConnection = await this.insertAwaiting(input);
        await this.discardExpiredWithoutHistory(input.connectorId);
        return { connection, replaced };
    }

    public async bindItem(id: string, item: MalvoItem, current: BankConnection): Promise<BankConnection | null> {
        return this.connections.applyStateIfMatches(id, CONNECTION_STATUSES.awaitingAuthorization, current.authorizationRequestedAt, {
            externalItemId: item.id,
            ...metadataPatchOf(item, current)
        });
    }

    public async adoptItemIfAwaiting(id: string, item: MalvoItem, current: BankConnection): Promise<BankConnection | null> {
        return this.connections.adoptItemIfAwaiting(
            id,
            { externalItemId: item.id, ...metadataPatchOf(item, current) },
            current.authorizationRequestedAt
        );
    }

    public async expireIfAwaitingWithoutItem(id: string, expectedVersion: Date | null): Promise<BankConnection | null> {
        return this.connections.expireIfAwaitingWithoutItem(id, expectedVersion);
    }

    public async applyAwaitingItem(id: string, item: MalvoItem, current: BankConnection): Promise<BankConnection | null> {
        return this.connections.applyStateIfMatches(id, CONNECTION_STATUSES.awaitingAuthorization, current.authorizationRequestedAt, {
            ...statusOfItem(item.status),
            ...metadataPatchOf(item, current)
        });
    }

    public async revokeIfAwaiting(
        id: string,
        expectedVersion?: Date | null,
        ownerMismatch: boolean = false
    ): Promise<BankConnection | null> {
        return this.connections.applyStateIfMatches(
            id,
            CONNECTION_STATUSES.awaitingAuthorization,
            expectedVersion,
            ownerMismatch ? OWNER_MISMATCH_REVOKED : REVOKED
        );
    }

    public async expireIfAwaiting(
        id: string,
        providerStatus: string | null,
        expectedVersion?: Date | null
    ): Promise<BankConnection | null> {
        return this.connections.applyStateIfMatches(id, CONNECTION_STATUSES.awaitingAuthorization, expectedVersion, {
            ...EXPIRED,
            providerStatus
        });
    }

    public async discardAwaiting(id: string, expectedVersion?: Date | null): Promise<BankConnection | null> {
        return this.connections.disconnectIfAwaitingWithoutItem(id, expectedVersion);
    }

    public async markReauthorizing(
        id: string,
        item: MalvoItem,
        current: BankConnection,
        authorizationRequestedAt: Date
    ): Promise<BankConnection | null> {
        try {
            return await this.connections.applyReauthorizing(id, current.authorizationRequestedAt, {
                status: CONNECTION_STATUSES.awaitingAuthorization,
                statusReason: null,
                ...metadataPatchOf(item, current),
                authorizationRequestedAt
            });
        } catch (error: unknown) {
            if (isUniqueViolationError(error, AWAITING_CONNECTION_UNIQUE_CONSTRAINT)) {
                throw new ConnectionCreationInProgressError(current.connectorId ?? 0);
            }
            throw error;
        }
    }

    public async applyItemIfStatusMatches(id: string, item: MalvoItem, current: BankConnection): Promise<BankConnection | null> {
        return this.connections.applyStateIfMatches(id, current.status, current.authorizationRequestedAt, {
            ...statusOfItem(item.status),
            ...metadataPatchOf(item, current)
        });
    }

    public async revoke(id: string, expectedVersion?: Date | null): Promise<BankConnection | null> {
        return this.connections.applyState(id, REVOKED, expectedVersion);
    }

    public async revokeOwnerMismatch(id: string, expectedVersion?: Date | null): Promise<BankConnection | null> {
        return this.connections.applyState(id, OWNER_MISMATCH_REVOKED, expectedVersion);
    }

    public async recordSync(id: string, succeeded: boolean, expectedVersion?: Date | null): Promise<void> {
        await this.connections.recordSync(id, new Date(), succeeded, expectedVersion);
    }

    public async expireStaleAwaitingWithoutItemAcrossTenants(cutoff: Date): Promise<number> {
        return this.connections.expireStaleAwaitingWithoutItemAcrossTenants(cutoff);
    }

    public async listStaleAwaitingWithItemAcrossTenants(cutoff: Date): Promise<StaleAwaitingConnection[]> {
        return this.connections.listStaleAwaitingWithItemAcrossTenants(cutoff);
    }

    public async findIncludingDeletedAcrossTenants(id: string): Promise<BankConnection | null> {
        return this.connections.findByIdIncludingDeletedAcrossTenants(id);
    }

    public async countByStatusAcrossTenants(): Promise<StatusCount[]> {
        return this.connections.countByStatusAcrossTenants();
    }

    public async listSyncableAcrossTenants(): Promise<ConnectionIdentity[]> {
        return this.connections.listSyncableAcrossTenants();
    }

    public async findIdentityAcrossTenants(id: string): Promise<ConnectionIdentity | null> {
        return this.connections.findIdentityAcrossTenants(id);
    }

    public async findIdentityWithDeletedAcrossTenants(id: string): Promise<ConnectionIdentity | null> {
        return this.connections.findIdentityWithDeletedAcrossTenants(id);
    }

    public async findIdentitiesByExternalItemAcrossTenants(externalItemId: string): Promise<ConnectionIdentity[]> {
        return this.connections.findIdentitiesByExternalItemAcrossTenants(externalItemId);
    }

    public async countAll(): Promise<number> {
        return this.connections.countAll();
    }

    public async hasAny(): Promise<boolean> {
        return this.connections.hasAny();
    }

    public async countConnected(): Promise<number> {
        return this.connections.countConnected();
    }

    public async countAuthorized(now?: Date): Promise<number> {
        return this.connections.countAuthorized(now);
    }

    private async replaceExpected(replacing: BankConnection | null, connectorId: number): Promise<BankConnection | null> {
        if (replacing === null) {
            return null;
        }
        if (replacing.externalItemId === null || (await this.hasHistory(replacing))) {
            throw new ConnectionCreationInProgressError(connectorId);
        }
        const replaced: BankConnection | null = await this.connections.disconnectIfMatches(
            replacing.id,
            replacing.status,
            replacing.authorizationRequestedAt
        );
        if (replaced === null) {
            throw new ConnectionCreationInProgressError(connectorId);
        }
        return replaced;
    }

    private async insertAwaiting(input: NewAwaitingConnection): Promise<BankConnection> {
        try {
            return await this.connections.createAwaiting(input);
        } catch (error: unknown) {
            if (isUniqueViolationError(error, AWAITING_CONNECTION_UNIQUE_CONSTRAINT)) {
                throw new ConnectionCreationInProgressError(input.connectorId);
            }
            throw error;
        }
    }

    private async discardExpiredWithoutHistory(connectorId: number): Promise<void> {
        const expired: BankConnection[] = await this.connections.listExpiredWithoutSuccessByConnector(connectorId);
        if (expired.length === 0) {
            return;
        }
        const ids: string[] = expired.map((connection: BankConnection): string => connection.id);
        const linked: Set<string> = new Set<string>(
            (await this.links.listByConnections(ids)).map((link: BankConnectionAccount): string => link.connectionId)
        );
        const withoutHistory: string[] = ids.filter((id: string): boolean => !linked.has(id));
        if (withoutHistory.length === 0) {
            return;
        }
        await this.connections.disconnectExpiredWithoutSuccess(withoutHistory, connectorId);
    }

    private async unlinkAfter(connections: readonly BankConnection[]): Promise<Disconnection> {
        const links: BankConnectionAccount[] = await this.links.unlinkConnections(
            connections.map((connection: BankConnection): string => connection.id)
        );
        return { connections, accountIds: [...new Set<string>(links.map((link: BankConnectionAccount): string => link.accountId))] };
    }
}
