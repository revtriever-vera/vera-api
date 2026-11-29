import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { MAX_LISTED_VALUES, NetWorthItemValueRow, NetWorthValue } from '../domain/net-worth.types';

@Injectable()
export class NetWorthItemValuesRepository extends TenantRepository<'NetWorthItemValues'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'NetWorthItemValues');
    }

    public async listByItems(itemIds: readonly string[]): Promise<NetWorthItemValueRow[]> {
        if (itemIds.length === 0) {
            return [];
        }
        return this.findMany(
            { itemId: itemIds },
            {
                limit: MAX_LISTED_VALUES,
                orderBy: [
                    { property: 'valueDate', direction: 'asc' },
                    { property: 'createdAt', direction: 'asc' }
                ]
            }
        );
    }

    public async replaceOn(itemId: string, value: NetWorthValue): Promise<NetWorthItemValueRow> {
        const existing: NetWorthItemValueRow | null = await this.findOne({ itemId, valueDate: new Date(`${value.valueDate}T00:00:00`) });
        if (existing !== null) {
            const updated: NetWorthItemValueRow | null = await this.updateRow(existing.id, {
                valueMinor: value.valueMinor,
                installmentsLeft: value.installmentsLeft
            });
            return updated ?? existing;
        }
        return this.createRow({
            id: IdUtil.newId(),
            companyId: this.companyId,
            itemId,
            valueDate: value.valueDate,
            valueMinor: value.valueMinor,
            installmentsLeft: value.installmentsLeft
        });
    }

    public async softDeleteByItem(itemId: string): Promise<void> {
        await this.updateManyRows({ itemId }, { deletedAt: new Date() });
    }
}
