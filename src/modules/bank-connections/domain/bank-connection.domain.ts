import { Injectable } from '@nestjs/common';
import { isUniqueViolationError } from '../../../core/database/database.errors';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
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
    NewAwaitingConnection,
    StatusCount
} from './bank-connections.types';
import { DerivedStatus, EXPIRED, OWNER_MISMATCH_REVOKED, REVOKED, statusOfItem } from './connection-status';

export interface Disconnection {
    readonly connections: readonly BankConnection[];
    readonly accountIds: readonly string[];
}

export interface PreparedAwaitingConnection {
    readonly connection: BankConnection;
    readonly replaced: BankConnection | null;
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

    @UsingTransaction()
    public async prepareAwaiting(input: NewAwaitingConnection): Promise<PreparedAwaitingConnection> {
        const existing: BankConnection | null = await this.connections.findAwaitingByConnector(input.connectorId);
        const replaced: BankConnection | null = await this.replaceExistingAwaiting(existing, input.connectorId);
        const connection: BankConnection = await this.insertAwaiting(input);
        return { connection, replaced };
    }

    public async bindItem(id: string, item: MalvoItem, current: BankConnection): Promise<BankConnection | null> {
        return this.connections.applyStateIfAwaiting(id, {
            externalItemId: item.id,
            providerStatus: item.status,
            connectorName: item.connectorName ?? current.connectorName,
            institutionLogoUrl: item.institutionLogoUrl ?? current.institutionLogoUrl,
            consentExpiresAt: item.consentExpiresAt ?? current.consentExpiresAt
        });
    }

    public async applyAwaitingItem(
        id: string,
        item: MalvoItem,
        current: BankConnection,
        derived: DerivedStatus
    ): Promise<BankConnection | null> {
        return this.connections.applyStateIfAwaiting(id, {
            status: derived.status,
            statusReason: derived.statusReason,
            providerStatus: item.status,
            connectorName: item.connectorName ?? current.connectorName,
            institutionLogoUrl: item.institutionLogoUrl ?? current.institutionLogoUrl,
            consentExpiresAt: item.consentExpiresAt ?? current.consentExpiresAt
        });
    }

    public async revokeIfAwaiting(id: string): Promise<BankConnection | null> {
        return this.connections.applyStateIfAwaiting(id, { status: REVOKED.status, statusReason: REVOKED.statusReason });
    }

    public async revokeOwnerMismatchIfAwaiting(id: string): Promise<BankConnection | null> {
        return this.connections.applyStateIfAwaiting(id, {
            status: OWNER_MISMATCH_REVOKED.status,
            statusReason: OWNER_MISMATCH_REVOKED.statusReason
        });
    }

    public async expireIfAwaiting(id: string, providerStatus: string | null): Promise<BankConnection | null> {
        return this.connections.applyStateIfAwaiting(id, {
            status: EXPIRED.status,
            statusReason: EXPIRED.statusReason,
            providerStatus
        });
    }

    public async discardAwaiting(id: string): Promise<void> {
        await this.connections.disconnectIfAwaiting(id);
    }

    public async markReauthorizing(id: string, item: MalvoItem, current: BankConnection): Promise<BankConnection | null> {
        try {
            return await this.connections.applyState(id, {
                status: CONNECTION_STATUSES.awaitingAuthorization,
                statusReason: null,
                providerStatus: item.status,
                connectorName: item.connectorName ?? current.connectorName,
                institutionLogoUrl: item.institutionLogoUrl ?? current.institutionLogoUrl,
                consentExpiresAt: item.consentExpiresAt ?? current.consentExpiresAt
            });
        } catch (error: unknown) {
            if (isUniqueViolationError(error, AWAITING_CONNECTION_UNIQUE_CONSTRAINT)) {
                throw new ConnectionCreationInProgressError(current.connectorId ?? 0);
            }
            throw error;
        }
    }

    public async applyItem(id: string, item: MalvoItem, current: BankConnection): Promise<BankConnection | null> {
        const derived: DerivedStatus = statusOfItem(item.status);
        return this.connections.applyState(id, {
            status: derived.status,
            statusReason: derived.statusReason,
            providerStatus: item.status,
            connectorName: item.connectorName ?? current.connectorName,
            institutionLogoUrl: item.institutionLogoUrl ?? current.institutionLogoUrl,
            consentExpiresAt: item.consentExpiresAt ?? current.consentExpiresAt
        });
    }

    public async revoke(id: string): Promise<BankConnection | null> {
        return this.connections.applyState(id, { status: REVOKED.status, statusReason: REVOKED.statusReason });
    }

    public async revokeOwnerMismatch(id: string): Promise<BankConnection | null> {
        return this.connections.applyState(id, {
            status: OWNER_MISMATCH_REVOKED.status,
            statusReason: OWNER_MISMATCH_REVOKED.statusReason
        });
    }

    public async recordSync(id: string, succeeded: boolean): Promise<void> {
        await this.connections.recordSync(id, new Date(), succeeded);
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

    public async countAll(): Promise<number> {
        return this.connections.countAll();
    }

    public async countConnected(): Promise<number> {
        return this.connections.countConnected();
    }

    private async replaceExistingAwaiting(existing: BankConnection | null, connectorId: number): Promise<BankConnection | null> {
        if (existing === null) {
            return null;
        }
        if (existing.externalItemId === null) {
            throw new ConnectionCreationInProgressError(connectorId);
        }
        const replaced: BankConnection | null = await this.connections.disconnectIfAwaiting(existing.id);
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

    private async unlinkAfter(connections: readonly BankConnection[]): Promise<Disconnection> {
        const links: BankConnectionAccount[] = await this.links.unlinkConnections(
            connections.map((connection: BankConnection): string => connection.id)
        );
        return { connections, accountIds: [...new Set<string>(links.map((link: BankConnectionAccount): string => link.accountId))] };
    }
}
