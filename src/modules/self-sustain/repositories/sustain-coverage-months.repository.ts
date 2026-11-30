import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { MAX_COVERAGE_MONTHS, SustainCoverageMonth } from '../domain/sustain-milestone.types';

@Injectable()
export class SustainCoverageMonthsRepository extends TenantRepository<'SustainCoverageMonths'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'SustainCoverageMonths');
    }

    public async recordOnce(month: string, coverageBps: number): Promise<void> {
        await this.insertBuilder()
            .values({ id: IdUtil.newId(), companyId: this.companyId, month, coverageBps })
            .onConflict((conflict) => conflict.columns(['companyId', 'month']).where('deletedAt', 'is', null).doNothing())
            .execute();
    }

    public async ofMonth(month: string): Promise<SustainCoverageMonth | null> {
        return this.findOne({ month });
    }

    public async ofMonths(months: readonly string[]): Promise<SustainCoverageMonth[]> {
        if (months.length === 0) {
            return [];
        }
        return this.findMany({ month: [...months] }, { limit: months.length });
    }

    public async notified(): Promise<SustainCoverageMonth[]> {
        return this.findMany({ milestoneBps: { '>': 0 } }, { limit: MAX_COVERAGE_MONTHS });
    }

    public async markMilestone(month: string, milestoneBps: number): Promise<void> {
        await this.updateManyRows({ month }, { milestoneBps, updatedAt: new Date() });
    }
}
