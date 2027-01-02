import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import {
    IMPORT_CHANGE_KINDS,
    NewTransactionImportChangeRow,
    TransactionImportChangePatch,
    TransactionImportChangeRow
} from '../domain/transactions.types';

type CreateImportChangeData = Pick<
    NewTransactionImportChangeRow,
    'importId' | 'transactionId' | 'kind' | 'beforeState' | 'afterState' | 'categoryUpdated'
>;

function toNewRow(row: CreateImportChangeData, companyId: string): NewTransactionImportChangeRow {
    return { id: IdUtil.newId(), companyId, ...row };
}

@Injectable()
export class TransactionImportChangesRepository extends TenantRepository<'TransactionImportChanges'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'TransactionImportChanges');
    }

    public async createManyIfAbsent(rows: readonly CreateImportChangeData[]): Promise<void> {
        if (rows.length === 0) {
            return;
        }
        await this.insertBuilder()
            .values(rows.map((row: CreateImportChangeData): NewTransactionImportChangeRow => toNewRow(row, this.companyId)))
            .onConflict((conflict) =>
                conflict.columns(['companyId', 'importId', 'transactionId']).where('deletedAt', 'is', null).doNothing()
            )
            .execute();
    }

    public async listByImport(importId: string): Promise<TransactionImportChangeRow[]> {
        return this.selectScoped()
            .selectAll()
            .where('importId', '=', importId)
            .where('kind', '<>', IMPORT_CHANGE_KINDS.identity)
            .orderBy('createdAt', 'asc')
            .orderBy('id', 'asc')
            .execute();
    }

    public async listByTransactionIds(transactionIds: readonly string[]): Promise<TransactionImportChangeRow[]> {
        if (transactionIds.length === 0) {
            return [];
        }
        return this.selectScoped()
            .selectAll()
            .where('transactionId', 'in', transactionIds)
            .where('kind', '<>', IMPORT_CHANGE_KINDS.identity)
            .orderBy('createdAt', 'asc')
            .orderBy('id', 'asc')
            .execute();
    }

    public async findLinksByExternalIds(externalIds: readonly string[]): Promise<TransactionImportChangeRow[]> {
        if (externalIds.length === 0) {
            return [];
        }
        return this.selectScoped()
            .selectAll()
            .where(this.rawSql<boolean>`"afterState"->>'externalId' = ANY(${[...externalIds]}::text[])`)
            .orderBy('createdAt', 'desc')
            .orderBy('id', 'desc')
            .execute();
    }

    public async listPage(offset: number, size: number): Promise<TransactionImportChangeRow[]> {
        return this.findMany(
            {},
            {
                limit: size,
                offset,
                orderBy: [
                    { property: 'createdAt', direction: 'asc' },
                    { property: 'id', direction: 'asc' }
                ]
            }
        );
    }

    public async patch(id: string, data: TransactionImportChangePatch): Promise<TransactionImportChangeRow | null> {
        return this.updateRow(id, data);
    }

    public async softDeleteByIds(ids: readonly string[]): Promise<number> {
        if (ids.length === 0) {
            return 0;
        }
        const removed: TransactionImportChangeRow[] = await this.updateManyRows({ id: [...ids] }, { deletedAt: new Date() });
        return removed.length;
    }

    public async softDeleteByImports(importIds: readonly string[]): Promise<number> {
        if (importIds.length === 0) {
            return 0;
        }
        const removed: TransactionImportChangeRow[] = await this.updateManyRows({ importId: [...importIds] }, { deletedAt: new Date() });
        return removed.length;
    }
}
