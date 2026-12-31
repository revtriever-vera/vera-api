import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import {
    BankConnection,
    CONNECTION_LIST_LIMIT,
    CONNECTION_STATUSES,
    ConnectionIdentity,
    ConnectionStatePatch,
    MALVO_PROVIDER,
    NewAwaitingConnection,
    StatusCount,
    SYNCABLE_CONNECTION_STATUSES
} from '../domain/bank-connections.types';

type CountRow = { total: string | number | bigint };

@Injectable()
export class BankConnectionsRepository extends TenantRepository<'BankConnections'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'BankConnections');
    }

    public override async findById(id: string): Promise<BankConnection | null> {
        return this.findOne({ id, provider: MALVO_PROVIDER });
    }

    public async listAll(): Promise<BankConnection[]> {
        return this.findMany(
            { provider: MALVO_PROVIDER },
            { limit: CONNECTION_LIST_LIMIT, orderBy: [{ property: 'createdAt', direction: 'asc' }] }
        );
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
            providerStatus: null
        });
    }

    public async disconnectIfAwaiting(id: string): Promise<BankConnection | null> {
        const [disconnected] = await this.updateManyRows(
            { id, provider: MALVO_PROVIDER, status: CONNECTION_STATUSES.awaitingAuthorization },
            { status: CONNECTION_STATUSES.disconnected, statusReason: null, deletedAt: new Date() }
        );
        return disconnected ?? null;
    }

    public async applyStateIfAwaiting(id: string, state: ConnectionStatePatch): Promise<BankConnection | null> {
        const [updated] = await this.updateManyRows(
            { id, provider: MALVO_PROVIDER, status: CONNECTION_STATUSES.awaitingAuthorization },
            state
        );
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

    public async applyState(id: string, state: ConnectionStatePatch): Promise<BankConnection | null> {
        const [updated] = await this.updateManyRows({ id, provider: MALVO_PROVIDER }, state);
        return updated ?? null;
    }

    public async recordSync(id: string, at: Date, succeeded: boolean): Promise<BankConnection | null> {
        const [updated] = await this.updateManyRows(
            { id, provider: MALVO_PROVIDER },
            succeeded ? { lastSyncAt: at, lastSuccessAt: at } : { lastSyncAt: at }
        );
        return updated ?? null;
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
}
