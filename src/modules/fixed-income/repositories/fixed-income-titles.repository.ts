import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { HolderFilter, holderWhereOf } from '../../../shared/holder/holder-filter';
import { Page } from '../../../shared/pagination/pagination.types';
import { IdUtil } from '../../../shared/utils/id.util';
import { FixedIncomeTitleRow, MAX_TITLES_PER_COMPANY, NewFixedIncomeTitle } from '../domain/fixed-income.types';

type TitleFields = Pick<
    NewFixedIncomeTitle,
    | 'kind'
    | 'name'
    | 'issuerId'
    | 'holderUserId'
    | 'liquidity'
    | 'indexer'
    | 'rateBps'
    | 'currency'
    | 'appliedMinor'
    | 'appliedAt'
    | 'maturityDate'
    | 'taxRegime'
    | 'importId'
>;

const LIST_LIMIT: number = MAX_TITLES_PER_COMPANY + 50;

@Injectable()
export class FixedIncomeTitlesRepository extends TenantRepository<'FixedIncomeTitles'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'FixedIncomeTitles');
    }

    public async insert(fields: TitleFields): Promise<FixedIncomeTitleRow> {
        return this.createRow({ id: IdUtil.newId(), companyId: this.companyId, ...fields });
    }

    public async insertSample(fields: TitleFields): Promise<FixedIncomeTitleRow> {
        return this.createRow({ id: IdUtil.newId(), companyId: this.companyId, isSample: true, ...fields });
    }

    public async listByImport(importId: string): Promise<FixedIncomeTitleRow[]> {
        return this.findMany({ importId }, { limit: LIST_LIMIT, orderBy: [{ property: 'createdAt', direction: 'asc' }] });
    }

    public async listByImports(importIds: readonly string[]): Promise<FixedIncomeTitleRow[]> {
        return this.findManyWhereIn('importId', importIds);
    }

    public async listReal(): Promise<FixedIncomeTitleRow[]> {
        return this.findMany({ isSample: false }, { limit: LIST_LIMIT, orderBy: [{ property: 'createdAt', direction: 'desc' }] });
    }

    public async listSamples(): Promise<FixedIncomeTitleRow[]> {
        return this.findMany({ isSample: true }, { limit: LIST_LIMIT, orderBy: [{ property: 'createdAt', direction: 'asc' }] });
    }

    public async hardDeleteSamples(): Promise<number> {
        return this.hardDeleteWhere({ isSample: true }, LIST_LIMIT);
    }

    public async listAll(): Promise<FixedIncomeTitleRow[]> {
        return this.findMany({}, { limit: LIST_LIMIT, orderBy: [{ property: 'createdAt', direction: 'desc' }] });
    }

    public async listByHolder(filter: HolderFilter): Promise<FixedIncomeTitleRow[]> {
        return this.findMany(holderWhereOf(filter), { limit: LIST_LIMIT, orderBy: [{ property: 'createdAt', direction: 'desc' }] });
    }

    public async clearHolder(userId: string): Promise<FixedIncomeTitleRow[]> {
        return this.updateManyRows({ holderUserId: userId }, { holderUserId: null });
    }

    public async countActive(): Promise<number> {
        const page: Page<FixedIncomeTitleRow> = await this.findAllPaginated({ page: 1, pageSize: 1 });
        return page.pagination.totalRecords;
    }

    public async patch(id: string, fields: TitleFields): Promise<FixedIncomeTitleRow | null> {
        return this.updateRow(id, fields);
    }

    public async softDelete(id: string): Promise<FixedIncomeTitleRow | null> {
        return this.softDeleteRow(id);
    }

    public async listCompanyIdsWithRealAcrossTenants(): Promise<string[]> {
        const rows: { companyId: string }[] = await this.selectSkipConstraint()
            .select('companyId')
            .distinct()
            .where('deletedAt', 'is', null)
            .where('isSample', '=', false)
            .orderBy('companyId')
            .execute();
        return rows.map((row: { companyId: string }): string => row.companyId);
    }
}
