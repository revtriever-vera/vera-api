import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { DeclaredPosition, DeclaredPositionData, MAX_POSITIONS_PER_COMPANY } from '../domain/positions.types';

@Injectable()
export class DeclaredPositionsRepository extends TenantRepository<'DeclaredPositions'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'DeclaredPositions');
    }

    public async insert(data: DeclaredPositionData): Promise<DeclaredPosition> {
        return this.createRow({ ...data, id: IdUtil.newId(), companyId: this.companyId });
    }

    public async list(): Promise<DeclaredPosition[]> {
        return this.findMany({}, { limit: MAX_POSITIONS_PER_COMPANY, orderBy: [{ property: 'id', direction: 'asc' }] });
    }

    public async count(): Promise<number> {
        const row: { total: string | number | bigint } | undefined = await this.selectScoped()
            .select((builder) => builder.fn.countAll().as('total'))
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async softDelete(id: string): Promise<DeclaredPosition | null> {
        return this.softDeleteRow(id);
    }
}
