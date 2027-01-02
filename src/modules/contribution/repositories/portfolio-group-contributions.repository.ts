import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { GroupContributionRow, NewGroupContributionRow } from '../domain/group-contribution-registration.types';

export type InsertGroupContributionRow = Pick<
    NewGroupContributionRow,
    'requestId' | 'changeId' | 'amountMinor' | 'valueDate' | 'requestedValueDate' | 'totalBeforeMinor' | 'totalAfterMinor' | 'allocations'
>;

@Injectable()
export class PortfolioGroupContributionsRepository extends TenantRepository<'PortfolioGroupContributions'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'PortfolioGroupContributions');
    }

    public async lockCompany(): Promise<void> {
        // eslint-disable-next-line local/repository-escape -- o advisory lock não tem linha nem tabela: serializa o registro e o desfazer de aportes por grupo de uma company
        await this.rawSql`SELECT pg_advisory_xact_lock(hashtext(${'portfolio-group-contributions:' + this.companyId}))`.execute(this.db);
    }

    public async findByRequestId(requestId: string): Promise<GroupContributionRow | null> {
        return this.findOne({ requestId });
    }

    public async findByChangeId(changeId: string): Promise<GroupContributionRow | null> {
        return this.findOne({ changeId });
    }

    public async listForExport(): Promise<GroupContributionRow[]> {
        return this.selectScoped().selectAll().orderBy('createdAt', 'asc').orderBy('id', 'asc').execute();
    }

    public async insert(data: InsertGroupContributionRow): Promise<GroupContributionRow> {
        return this.createRow({ id: IdUtil.newId(), companyId: this.companyId, ...data });
    }

    public async markUndone(id: string): Promise<GroupContributionRow | null> {
        return this.updateRow(id, { undoneAt: new Date() });
    }
}
