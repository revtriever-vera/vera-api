import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { WhereFilter } from '../../../core/database/repositories/global.repository';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import {
    ACCOUNT_ERASE_CONNECTION_LIMIT,
    BankConnection,
    CONNECTION_LIST_LIMIT,
    CONNECTION_STATUSES,
    ConnectionIdentity,
    ConnectionStatePatch,
    MALVO_PROVIDER,
    NewAwaitingConnection,
    STATUS_REASONS,
    StatusCount,
    SYNCABLE_CONNECTION_STATUSES
} from '../domain/bank-connections.types';

type CountRow = { total: string | number | bigint };

const EXPIRED_PATCH: { readonly status: string; readonly statusReason: string } = {
    status: CONNECTION_STATUSES.expired,
    statusReason: STATUS_REASONS.authorizationExpired
};

function versionedWhere(id: string, expectedVersion?: Date | null): WhereFilter<'BankConnections'> {
    if (expectedVersion === undefined) {
        return { id, provider: MALVO_PROVIDER };
    }
    return { id, provider: MALVO_PROVIDER, authorizationRequestedAt: expectedVersion };
}

function awaitingWhere(id: string, expectedVersion?: Date | null): WhereFilter<'BankConnections'> {
    return { ...versionedWhere(id, expectedVersion), status: CONNECTION_STATUSES.awaitingAuthorization };
}

function syncableWhere(id: string, expectedVersion?: Date | null): WhereFilter<'BankConnections'> {
    return { ...versionedWhere(id, expectedVersion), status: [...SYNCABLE_CONNECTION_STATUSES] };
}

@Injectable()
export class BankConnectionsRepository extends TenantRepository<'BankConnections'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'BankConnections');
    }

    public override async findById(id: string): Promise<BankConnection | null> {
        return this.findOne({ id, provider: MALVO_PROVIDER });
    }

    public async findByIdIncludingDeleted(id: string): Promise<BankConnection | null> {
        const rows: BankConnection[] = await this.findManyWithDeleted({ id, provider: MALVO_PROVIDER }, 1);
        return rows[0] ?? null;
    }

    public async listAll(): Promise<BankConnection[]> {
        return this.findMany(
            { provider: MALVO_PROVIDER },
            { limit: CONNECTION_LIST_LIMIT, orderBy: [{ property: 'createdAt', direction: 'asc' }] }
        );
    }

    public async listAllIncludingDeleted(): Promise<BankConnection[]> {
        return this.findManyWithDeleted({ provider: MALVO_PROVIDER }, ACCOUNT_ERASE_CONNECTION_LIMIT);
    }

    public async countAll(): Promise<number> {
        const row: CountRow | undefined = await this.selectScoped()
            .select((builder) => builder.fn.countAll().as('total'))
            .where('provider', '=', MALVO_PROVIDER)
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async countConnected(): Promise<number> {
        const row: CountRow | undefined = await this.selectScoped()
            .select((builder) => builder.fn.countAll().as('total'))
            .where('provider', '=', MALVO_PROVIDER)
            .where('status', 'in', [...SYNCABLE_CONNECTION_STATUSES])
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async findAwaitingByConnector(connectorId: number): Promise<BankConnection | null> {
        return this.findOne({ provider: MALVO_PROVIDER, connectorId, status: CONNECTION_STATUSES.awaitingAuthorization });
    }

    public async createAwaiting(input: NewAwaitingConnection): Promise<BankConnection> {
        return this.createRow({
            id: input.id,
            companyId: this.companyId,
            provider: MALVO_PROVIDER,
            externalItemId: null,
            connectorId: input.connectorId,
            connectorName: input.connectorName,
            institutionLogoUrl: input.institutionLogoUrl,
            status: CONNECTION_STATUSES.awaitingAuthorization,
            statusReason: null,
            providerStatus: null,
            authorizationRequestedAt: input.authorizationRequestedAt
        });
    }

    public async disconnectIfAwaiting(id: string, expectedVersion?: Date | null): Promise<BankConnection | null> {
        const [disconnected] = await this.updateManyRows(awaitingWhere(id, expectedVersion), {
            status: CONNECTION_STATUSES.disconnected,
            statusReason: null,
            deletedAt: new Date()
        });
        return disconnected ?? null;
    }

    public async applyStateIfAwaiting(
        id: string,
        state: ConnectionStatePatch,
        expectedVersion?: Date | null
    ): Promise<BankConnection | null> {
        const [updated] = await this.updateManyRows(awaitingWhere(id, expectedVersion), state);
        return updated ?? null;
    }

    public async adoptItemIfAwaiting(
        id: string,
        state: ConnectionStatePatch,
        expectedVersion: Date | null
    ): Promise<BankConnection | null> {
        const [updated] = await this.updateManyRows({ ...awaitingWhere(id, expectedVersion), externalItemId: null }, state);
        return updated ?? null;
    }

    public async expireIfAwaitingWithoutItem(id: string, expectedVersion: Date | null): Promise<BankConnection | null> {
        const [updated] = await this.updateManyRows({ ...awaitingWhere(id, expectedVersion), externalItemId: null }, EXPIRED_PATCH);
        return updated ?? null;
    }

    public async disconnectOne(id: string): Promise<BankConnection | null> {
        const [disconnected] = await this.updateManyRows(
            { id, provider: MALVO_PROVIDER },
            { status: CONNECTION_STATUSES.disconnected, statusReason: null, deletedAt: new Date() }
        );
        return disconnected ?? null;
    }

    public async listSyncable(): Promise<BankConnection[]> {
        return this.findMany(
            { provider: MALVO_PROVIDER, status: [...SYNCABLE_CONNECTION_STATUSES] },
            { limit: CONNECTION_LIST_LIMIT, orderBy: [{ property: 'createdAt', direction: 'asc' }] }
        );
    }

    public async applyState(id: string, state: ConnectionStatePatch, expectedVersion?: Date | null): Promise<BankConnection | null> {
        const [updated] = await this.updateManyRows(versionedWhere(id, expectedVersion), state);
        return updated ?? null;
    }

    public async applyStateIfSyncable(
        id: string,
        state: ConnectionStatePatch,
        expectedVersion?: Date | null
    ): Promise<BankConnection | null> {
        const [updated] = await this.updateManyRows(syncableWhere(id, expectedVersion), state);
        return updated ?? null;
    }

    public async applyStateIfMatches(
        id: string,
        expectedStatus: string,
        expectedVersion: Date | null,
        state: ConnectionStatePatch
    ): Promise<BankConnection | null> {
        const [updated] = await this.updateManyRows(
            { id, provider: MALVO_PROVIDER, status: expectedStatus, authorizationRequestedAt: expectedVersion },
            state
        );
        return updated ?? null;
    }

    public async recordSync(id: string, at: Date, succeeded: boolean, expectedVersion?: Date | null): Promise<BankConnection | null> {
        const [updated] = await this.updateManyRows(
            syncableWhere(id, expectedVersion),
            succeeded ? { lastSyncAt: at, lastSuccessAt: at } : { lastSyncAt: at }
        );
        return updated ?? null;
    }

    public async expireStaleAwaitingAcrossTenants(cutoff: Date): Promise<BankConnection[]> {
        // eslint-disable-next-line local/repository-escape, no-restricted-syntax -- varredura diária de autorizações vencidas, em todas as companies
        return this.db
            .updateTable('BankConnections')
            .set({ ...EXPIRED_PATCH, updatedAt: new Date() })
            .where('deletedAt', 'is', null)
            .where('provider', '=', MALVO_PROVIDER)
            .where('status', '=', CONNECTION_STATUSES.awaitingAuthorization)
            .where((eb) =>
                eb.or([
                    eb('authorizationRequestedAt', '<', cutoff),
                    eb.and([eb('authorizationRequestedAt', 'is', null), eb('createdAt', '<', cutoff)])
                ])
            )
            .returningAll()
            .execute();
    }

    public async countByStatusAcrossTenants(): Promise<StatusCount[]> {
        const rows: (CountRow & { status: string })[] = await this.selectSkipConstraint()
            .select(['status', (builder) => builder.fn.countAll().as('total')])
            .where('deletedAt', 'is', null)
            .where('provider', '=', MALVO_PROVIDER)
            .groupBy('status')
            .execute();
        return rows.map((row): StatusCount => ({ status: row.status, total: Number(row.total) }));
    }

    public async listSyncableAcrossTenants(): Promise<ConnectionIdentity[]> {
        const rows: { id: string; companyId: string; provider: string }[] = await this.selectSkipConstraint()
            .select(['id', 'companyId', 'provider'])
            .where('deletedAt', 'is', null)
            .where('provider', '=', MALVO_PROVIDER)
            .where('status', 'in', [...SYNCABLE_CONNECTION_STATUSES])
            .orderBy('createdAt', 'asc')
            .execute();
        return rows;
    }

    public async findIdentityAcrossTenants(id: string): Promise<ConnectionIdentity | null> {
        const row: BankConnection | null = await this.findOneSkipConstraint({ id });
        return row === null ? null : { id: row.id, companyId: row.companyId, provider: row.provider };
    }

    public async findByIdIncludingDeletedAcrossTenants(id: string): Promise<BankConnection | null> {
        const row: BankConnection | undefined = await this.selectSkipConstraint()
            .selectAll()
            .where('id', '=', id)
            .where('provider', '=', MALVO_PROVIDER)
            .executeTakeFirst();
        return row ?? null;
    }

    public async findIdentityWithDeletedAcrossTenants(id: string): Promise<ConnectionIdentity | null> {
        const row: ConnectionIdentity | undefined = await this.selectSkipConstraint()
            .select(['id', 'companyId', 'provider'])
            .where('id', '=', id)
            .executeTakeFirst();
        return row ?? null;
    }

    public async findIdentitiesByExternalItemAcrossTenants(externalItemId: string): Promise<ConnectionIdentity[]> {
        const rows: { id: string; companyId: string; provider: string }[] = await this.selectSkipConstraint()
            .select(['id', 'companyId', 'provider'])
            .where('deletedAt', 'is', null)
            .where('provider', '=', MALVO_PROVIDER)
            .where('externalItemId', '=', externalItemId)
            .execute();
        return rows;
    }
}
