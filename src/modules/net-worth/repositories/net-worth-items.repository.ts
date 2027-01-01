import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { HolderFilter, holderWhereOf } from '../../../shared/holder/holder-filter';
import { IdUtil } from '../../../shared/utils/id.util';
import { MAX_LISTED_ITEMS, NetWorthItemPatch, NetWorthItemRow, NewNetWorthItem } from '../domain/net-worth.types';

type ItemFields = Pick<NewNetWorthItem, 'kind' | 'name' | 'holderUserId' | 'installmentMinor'>;

@Injectable()
export class NetWorthItemsRepository extends TenantRepository<'NetWorthItems'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'NetWorthItems');
    }

    public async lockWrites(): Promise<void> {
        // eslint-disable-next-line local/repository-escape -- o advisory lock não tem linha nem tabela: serializa as escritas de itens de patrimônio de uma company
        await this.rawSql`SELECT pg_advisory_xact_lock(hashtext(${'net-worth:' + this.companyId}))`.execute(this.db);
    }

    public async insert(fields: ItemFields): Promise<NetWorthItemRow> {
        return this.createRow({ id: IdUtil.newId(), companyId: this.companyId, ...fields });
    }

    public async listByHolder(filter: HolderFilter): Promise<NetWorthItemRow[]> {
        return this.findMany(holderWhereOf(filter), { limit: MAX_LISTED_ITEMS, orderBy: [{ property: 'createdAt', direction: 'asc' }] });
    }

    public async listOfHolder(userId: string): Promise<NetWorthItemRow[]> {
        return this.findMany({ holderUserId: userId }, { limit: MAX_LISTED_ITEMS });
    }

    public async countActive(): Promise<number> {
        const row: { total: string | number | bigint } | undefined = await this.selectScoped()
            .where('endedOn', 'is', null)
            .select((builder) => builder.fn.countAll().as('total'))
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async hasAny(): Promise<boolean> {
        const row: { id: string } | undefined = await this.selectScoped().select('id').limit(1).executeTakeFirst();
        return row !== undefined;
    }

    public async patch(id: string, patch: NetWorthItemPatch): Promise<NetWorthItemRow | null> {
        return this.updateRow(id, patch);
    }

    public async softDelete(id: string): Promise<NetWorthItemRow | null> {
        return this.softDeleteRow(id);
    }
}
