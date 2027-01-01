import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { WhereFilter } from '../../../core/database/repositories/global.repository';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import {
    BankConnection,
    CONNECTION_LIST_LIMIT,
    CONNECTION_STATUSES,
    ConnectionIdentity,
    ConnectionStatePatch,
    MALVO_PROVIDER,
    NewAwaitingConnection,
    REAUTHORIZABLE_DB_STATUSES,
    STATUS_REASONS,
    StaleAwaitingConnection,
    StatusCount,
    SYNCABLE_CONNECTION_STATUSES
} from '../domain/bank-connections.types';

type CountRow = { total: string | number | bigint };
type StaleAwaitingRow = { id: string; companyId: string; authorizationRequestedAt: Date | null };

function disconnectedPatch(): ConnectionStatePatch & { readonly deletedAt: Date } {
    return { status: CONNECTION_STATUSES.disconnected, statusReason: null, deletedAt: new Date() };
}

function versionedWhere(id: string, expectedVersion?: Date | null): WhereFilter<'BankConnections'> {
    if (expectedVersion === undefined) {
        return { id, provider: MALVO_PROVIDER };
    }
    return { id, provider: MALVO_PROVIDER, authorizationRequestedAt: expectedVersion };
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

    public async lockAllIncludingDeleted(): Promise<BankConnection[]> {
        return this.applyWhere(this.selectSkipConstraint().selectAll(), this.scopedWithDeleted({ provider: MALVO_PROVIDER }))
            .forUpdate()
            .execute();
    }

    public async countAll(): Promise<number> {
        const row: CountRow | undefined = await this.selectScoped()
            .select((builder) => builder.fn.countAll().as('total'))
            .where('provider', '=', MALVO_PROVIDER)
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async hasAny(): Promise<boolean> {
        const row: { id: string } | undefined = await this.selectScoped()
            .select('id')
            .where('provider', '=', MALVO_PROVIDER)
            .limit(1)
            .executeTakeFirst();
        return row !== undefined;
    }

    public async countConnected(): Promise<number> {
        const row: CountRow | undefined = await this.selectScoped()
            .select((builder) => builder.fn.countAll().as('total'))
            .where('provider', '=', MALVO_PROVIDER)
            .where('status', 'in', [...SYNCABLE_CONNECTION_STATUSES])
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async countAuthorized(now: Date = new Date()): Promise<number> {
        const row: CountRow | undefined = await this.selectScoped()
            .select((builder) => builder.fn.countAll().as('total'))
            .where('provider', '=', MALVO_PROVIDER)
            .where('status', '=', CONNECTION_STATUSES.active)
            .where((eb) => eb.or([eb('consentExpiresAt', 'is', null), eb('consentExpiresAt', '>', now)]))
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async findAwaitingByConnector(connectorId: number): Promise<BankConnection | null> {
        return this.findOne({ provider: MALVO_PROVIDER, connectorId, status: CONNECTION_STATUSES.awaitingAuthorization });
    }

    public async listExpiredWithoutSuccessByConnector(connectorId: number): Promise<BankConnection[]> {
        return this.selectScoped()
            .selectAll()
            .where('provider', '=', MALVO_PROVIDER)
            .where('connectorId', '=', connectorId)
            .where('status', '=', CONNECTION_STATUSES.expired)
            .where('lastSuccessAt', 'is', null)
            .forUpdate()
            .execute();
    }

    public async disconnectExpiredWithoutSuccess(ids: readonly string[], connectorId: number): Promise<BankConnection[]> {
        if (ids.length === 0) {
            return [];
        }
        return this.updateManyRows(
            {
                id: [...ids],
                provider: MALVO_PROVIDER,
                connectorId,
                status: CONNECTION_STATUSES.expired,
                lastSuccessAt: null
            },
            disconnectedPatch()
        );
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

    public async disconnectIfMatches(id: string, expectedStatus: string, expectedVersion?: Date | null): Promise<BankConnection | null> {
        return this.patchFirst({ ...versionedWhere(id, expectedVersion), status: expectedStatus }, disconnectedPatch());
    }

    public async disconnectIfAwaitingWithoutItem(id: string, expectedVersion?: Date | null): Promise<BankConnection | null> {
        return this.patchFirst(
            { ...versionedWhere(id, expectedVersion), status: CONNECTION_STATUSES.awaitingAuthorization, externalItemId: null },
            disconnectedPatch()
        );
    }

    public async adoptItemIfAwaiting(
        id: string,
        state: ConnectionStatePatch,
        expectedVersion: Date | null
    ): Promise<BankConnection | null> {
        return this.patchFirst(
            { ...versionedWhere(id, expectedVersion), status: CONNECTION_STATUSES.awaitingAuthorization, externalItemId: null },
            state
        );
    }

    public async expireIfAwaitingWithoutItem(id: string, expectedVersion: Date | null): Promise<BankConnection | null> {
        return this.patchFirst(
            { ...versionedWhere(id, expectedVersion), status: CONNECTION_STATUSES.awaitingAuthorization, externalItemId: null },
            { status: CONNECTION_STATUSES.expired, statusReason: STATUS_REASONS.authorizationExpired }
        );
    }

    public async disconnectOne(id: string): Promise<BankConnection | null> {
        return this.patchFirst({ id, provider: MALVO_PROVIDER }, disconnectedPatch());
    }

    public async listSyncable(): Promise<BankConnection[]> {
        return this.findMany(
            { provider: MALVO_PROVIDER, status: [...SYNCABLE_CONNECTION_STATUSES] },
            { limit: CONNECTION_LIST_LIMIT, orderBy: [{ property: 'createdAt', direction: 'asc' }] }
        );
    }

    public async applyState(id: string, state: ConnectionStatePatch, expectedVersion?: Date | null): Promise<BankConnection | null> {
        return this.patchFirst(versionedWhere(id, expectedVersion), state);
    }

    public async applyStateIfMatches(
        id: string,
        expectedStatus: string,
        expectedVersion: Date | null | undefined,
        state: ConnectionStatePatch
    ): Promise<BankConnection | null> {
        return this.patchFirst({ ...versionedWhere(id, expectedVersion), status: expectedStatus }, state);
    }

    public async applyReauthorizing(id: string, expectedVersion: Date | null, state: ConnectionStatePatch): Promise<BankConnection | null> {
        return this.patchFirst({ ...versionedWhere(id, expectedVersion), status: [...REAUTHORIZABLE_DB_STATUSES] }, state);
    }

    public async recordSync(id: string, at: Date, succeeded: boolean, expectedVersion?: Date | null): Promise<BankConnection | null> {
        const where: WhereFilter<'BankConnections'> = succeeded
            ? { ...versionedWhere(id, expectedVersion), status: [...SYNCABLE_CONNECTION_STATUSES] }
            : versionedWhere(id, expectedVersion);
        return this.patchFirst(where, succeeded ? { lastSyncAt: at, lastSuccessAt: at } : { lastSyncAt: at });
    }

    public async expireStaleAwaitingWithoutItemAcrossTenants(cutoff: Date): Promise<number> {
        // eslint-disable-next-line local/repository-escape, no-restricted-syntax -- varredura diária de autorizações sem Item vencidas, em todas as companies
        const result: { numUpdatedRows: bigint } = await this.db
            .updateTable('BankConnections')
            .set({ status: CONNECTION_STATUSES.expired, statusReason: STATUS_REASONS.authorizationExpired, updatedAt: new Date() })
            .where('deletedAt', 'is', null)
            .where('provider', '=', MALVO_PROVIDER)
            .where('status', '=', CONNECTION_STATUSES.awaitingAuthorization)
            .where((eb) => eb.or([eb('externalItemId', 'is', null), eb('authorizationRequestedAt', 'is', null)]))
            .where((eb) =>
                eb.or([
                    eb('authorizationRequestedAt', '<', cutoff),
                    eb.and([eb('authorizationRequestedAt', 'is', null), eb('createdAt', '<', cutoff)])
                ])
            )
            .executeTakeFirstOrThrow();
        return Number(result.numUpdatedRows);
    }

    public async listStaleAwaitingWithItemAcrossTenants(cutoff: Date): Promise<StaleAwaitingConnection[]> {
        const rows: StaleAwaitingRow[] = await this.selectSkipConstraint()
            .select(['id', 'companyId', 'authorizationRequestedAt'])
            .where('deletedAt', 'is', null)
            .where('provider', '=', MALVO_PROVIDER)
            .where('status', '=', CONNECTION_STATUSES.awaitingAuthorization)
            .where('externalItemId', 'is not', null)
            .where('authorizationRequestedAt', 'is not', null)
            .where('authorizationRequestedAt', '<', cutoff)
            .orderBy('authorizationRequestedAt', 'asc')
            .execute();
        return rows.filter((row: StaleAwaitingRow): row is StaleAwaitingConnection => row.authorizationRequestedAt !== null);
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

    private async patchFirst(
        where: WhereFilter<'BankConnections'>,
        patch: ConnectionStatePatch & { readonly deletedAt?: Date; readonly lastSyncAt?: Date; readonly lastSuccessAt?: Date }
    ): Promise<BankConnection | null> {
        const [updated] = await this.updateManyRows(where, patch);
        return updated ?? null;
    }
}
