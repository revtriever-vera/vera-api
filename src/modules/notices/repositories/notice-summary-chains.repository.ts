import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { NoticeSummaryChain } from '../domain/notices.types';

export interface ChainFinish {
    readonly lastRunOn: string;
    readonly emptyWeeks: number;
    readonly scheduledFor: string | null;
}

@Injectable()
export class NoticeSummaryChainsRepository extends TenantRepository<'NoticeSummaryChains'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'NoticeSummaryChains');
    }

    public async ofCompany(): Promise<NoticeSummaryChain | null> {
        return this.findOne({});
    }

    public async schedule(scheduledFor: string, resetEmpty: boolean): Promise<NoticeSummaryChain> {
        const now: Date = new Date();
        return this.upsertRow(
            { id: IdUtil.newId(), companyId: this.companyId, emptyWeeks: 0, scheduledFor },
            {
                columns: ['companyId'],
                update: resetEmpty ? { scheduledFor, emptyWeeks: 0, updatedAt: now } : { scheduledFor, updatedAt: now }
            }
        );
    }

    public async finish(expectedLastRunOn: string | null, patch: ChainFinish): Promise<boolean> {
        const rows: NoticeSummaryChain[] = await this.updateManyRows({ lastRunOn: expectedLastRunOn }, { ...patch, updatedAt: new Date() });
        return rows.length > 0;
    }
}
