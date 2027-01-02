import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { MonthlyPlanKind, MonthlyPlanRow } from '../domain/monthly-plan.types';

@Injectable()
export class MonthlyPlansRepository extends TenantRepository<'SpendingMonthlyPlans'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'SpendingMonthlyPlans');
    }

    public async findEffective(month: string): Promise<MonthlyPlanRow[]> {
        return this.selectScoped()
            .selectAll()
            .distinctOn('kind')
            .where('effectiveFrom', '<=', month)
            .where('defined', '=', true)
            .orderBy('kind')
            .orderBy('effectiveFrom', 'desc')
            .execute();
    }

    public async findForMonth(month: string): Promise<MonthlyPlanRow[]> {
        return this.selectScoped().selectAll().where('effectiveFrom', '=', month).execute();
    }

    public async findLatestBefore(kind: MonthlyPlanKind, month: string): Promise<MonthlyPlanRow | null> {
        const row: MonthlyPlanRow | undefined = await this.selectScoped()
            .selectAll()
            .where('kind', '=', kind)
            .where('effectiveFrom', '<', month)
            .where('defined', '=', true)
            .orderBy('effectiveFrom', 'desc')
            .limit(1)
            .executeTakeFirst();
        return row ?? null;
    }

    public async lock(kind: MonthlyPlanKind, month: string): Promise<MonthlyPlanRow> {
        await this.insertBuilder()
            .values({ id: IdUtil.newId(), companyId: this.companyId, kind, effectiveFrom: month })
            .onConflict((conflict) => conflict.doNothing())
            .execute();
        return this.selectScoped()
            .selectAll()
            .where('kind', '=', kind)
            .where('effectiveFrom', '=', month)
            .forUpdate()
            .executeTakeFirstOrThrow();
    }

    public async saveValue(id: string, defined: boolean, amountMinor: number | null): Promise<string> {
        const revision: string = IdUtil.newId();
        await this.updateRow(id, { defined, amountMinor, revision });
        return revision;
    }

    public async listRecorded(): Promise<MonthlyPlanRow[]> {
        return this.selectScoped().selectAll().where('defined', '=', true).orderBy('kind').orderBy('effectiveFrom').execute();
    }
}
