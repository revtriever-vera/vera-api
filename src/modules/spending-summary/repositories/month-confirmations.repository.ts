import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { ConfirmationRow, MonthConfirmation } from '../domain/month-coverage.types';

@Injectable()
export class MonthConfirmationsRepository extends TenantRepository<'SpendingMonthConfirmations'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'SpendingMonthConfirmations');
    }

    public async lock(month: string): Promise<ConfirmationRow> {
        await this.insertBuilder()
            .values({ id: IdUtil.newId(), companyId: this.companyId, month })
            .onConflict((conflict) => conflict.doNothing())
            .execute();
        return this.selectScoped().selectAll().where('month', '=', month).forUpdate().executeTakeFirstOrThrow();
    }

    public async change(id: string, confirmed: boolean): Promise<MonthConfirmation> {
        const revision: string = IdUtil.newId();
        await this.updateRow(id, { confirmed, revision });
        return { confirmed, revision };
    }

    public async confirmedMonths(): Promise<string[]> {
        const rows: { month: string }[] = await this.selectScoped()
            .select('month')
            .where('confirmed', '=', true)
            .orderBy('month')
            .execute();
        return rows.map((row: { month: string }): string => row.month);
    }
}
