import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { BalanceSnapshotColumns } from '../domain/balance.mapper';
import { BALANCE_GROUPS, BalanceGroup, BalanceRow, NewBalance } from '../domain/investment-balances.types';
import { BalanceFields, BalanceUndoRef, ReplacedTarget } from '../validation/investment-balances.schemas';

export type BalanceInsert = Pick<NewBalance, 'group' | 'source' | 'isGroupTotal' | 'replacesKind' | 'replacesId'> &
    BalanceSnapshotColumns &
    BalanceFields;

export interface BalanceBatchEntry {
    readonly id: string;
    readonly fields: BalanceInsert;
}

export type BalanceReversePatch = BalanceFields & Partial<Pick<NewBalance, 'group'>> & Partial<BalanceSnapshotColumns>;

@Injectable()
export class InvestmentBalancesRepository extends TenantRepository<'InvestmentBalances'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'InvestmentBalances');
    }

    public async list(): Promise<BalanceRow[]> {
        return this.selectScoped().selectAll().orderBy('id', 'asc').execute();
    }

    public async findByIdsWithDeleted(ids: readonly string[]): Promise<BalanceRow[]> {
        if (ids.length === 0) {
            return [];
        }
        return this.findManyWithDeleted({ id: [...ids] }, ids.length);
    }

    public async findByRequestIdWithDeleted(requestId: string): Promise<BalanceRow[]> {
        return this.findManyWithDeleted({ requestId }, BALANCE_GROUPS.length);
    }

    public async findByReplaces(target: ReplacedTarget): Promise<BalanceRow | null> {
        return this.findOne({ replacesKind: target.kind, replacesId: target.id });
    }

    public async hasGroupTotal(group: BalanceGroup): Promise<boolean> {
        return (await this.findOne({ group, isGroupTotal: true })) !== null;
    }

    public async insert(undo: BalanceUndoRef, fields: BalanceInsert): Promise<BalanceRow> {
        return this.createRow({ ...fields, id: undo.balanceId, changeId: undo.changeId, companyId: this.companyId });
    }

    public async insertBatch(
        entries: readonly BalanceBatchEntry[],
        changeId: string,
        requestId: string | null = null
    ): Promise<BalanceRow[]> {
        if (entries.length === 0) {
            return [];
        }
        return this.createManyRows(
            entries.map((entry: BalanceBatchEntry): NewBalance => ({
                ...entry.fields,
                id: entry.id,
                changeId,
                requestId,
                companyId: this.companyId
            }))
        );
    }

    public async replaceByIds(ids: readonly string[], changeId: string): Promise<BalanceRow[]> {
        if (ids.length === 0) {
            return [];
        }
        return this.updateManyRows({ id: [...ids] }, { deletedAt: new Date(), changeId });
    }

    public async retireStale(id: string): Promise<void> {
        await this.updateRow(id, { deletedAt: new Date(), changeId: IdUtil.newId() });
    }

    public async discard(undo: BalanceUndoRef): Promise<BalanceRow | null> {
        return this.updateRow(undo.balanceId, { deletedAt: new Date(), changeId: undo.changeId });
    }

    public async discardBatch(ids: readonly string[], changeId: string): Promise<string[]> {
        if (ids.length === 0) {
            return [];
        }
        const rows: BalanceRow[] = await this.updateManyRows(
            { id: [...ids], changeId },
            { deletedAt: new Date(), changeId: IdUtil.newId() }
        );
        return rows.map((row: BalanceRow): string => row.id);
    }

    public async reverseWrite(undo: BalanceUndoRef, previous: BalanceReversePatch): Promise<boolean> {
        const rows: BalanceRow[] = await this.updateManyRows(
            { id: undo.balanceId, changeId: undo.changeId },
            { ...previous, changeId: IdUtil.newId() }
        );
        return rows.length > 0;
    }

    public async restore(ids: readonly string[], changeId: string): Promise<string[]> {
        if (ids.length === 0) {
            return [];
        }
        const rows: BalanceRow[] = await this.updateManyRowsWithDeleted(
            { id: [...ids], changeId },
            { deletedAt: null, changeId: IdUtil.newId() }
        );
        return rows.map((row: BalanceRow): string => row.id);
    }
}
