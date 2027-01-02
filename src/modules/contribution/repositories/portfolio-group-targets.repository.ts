import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { GroupTargetsColumns, GroupTargetsRow } from '../domain/group-targets.types';

export interface SaveGroupTargetsRow extends GroupTargetsColumns {
    readonly changeId: string;
    readonly previousTargets: string;
}

@Injectable()
export class PortfolioGroupTargetsRepository extends TenantRepository<'PortfolioGroupTargets'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'PortfolioGroupTargets');
    }

    public async findCurrent(): Promise<GroupTargetsRow | null> {
        return this.findOne({});
    }

    public async findByChangeIdWithDeleted(changeId: string): Promise<GroupTargetsRow | null> {
        const rows: GroupTargetsRow[] = await this.findManyWithDeleted({ changeId }, 1);
        return rows[0] ?? null;
    }

    public async lockCompany(): Promise<GroupTargetsRow | null> {
        // eslint-disable-next-line local/repository-escape -- o advisory lock não tem linha nem tabela: serializa a gravação e o desfazer da divisão de uma company
        await this.rawSql`SELECT pg_advisory_xact_lock(hashtext(${'portfolio-group-targets:' + this.companyId}))`.execute(this.db);
        return this.findOne({});
    }

    public async saveCurrent(data: SaveGroupTargetsRow): Promise<GroupTargetsRow> {
        return this.upsertRow(
            { id: IdUtil.newId(), companyId: this.companyId, ...data, deletedAt: null },
            { columns: ['companyId'], update: { ...data, deletedAt: null, updatedAt: new Date() } }
        );
    }

    public async clearFirstSave(changeId: string): Promise<GroupTargetsRow | null> {
        const rows: GroupTargetsRow[] = await this.updateManyRows({ changeId }, { previousTargets: null, deletedAt: new Date() });
        return rows[0] ?? null;
    }

    public async restoreTargets(changeId: string, columns: GroupTargetsColumns): Promise<GroupTargetsRow | null> {
        const rows: GroupTargetsRow[] = await this.updateManyRowsWithDeleted(
            { changeId },
            { ...columns, previousTargets: null, deletedAt: null }
        );
        return rows[0] ?? null;
    }
}
