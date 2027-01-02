import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { BalanceGroup, BalanceRow, NewBalance } from '../domain/investment-balances.types';
import { BalanceFields, ReplacedTarget, UndoBalanceDto } from '../validation/investment-balances.schemas';

export type BalanceInsert = Pick<NewBalance, 'group' | 'source' | 'isGroupTotal' | 'replacesKind' | 'replacesId'> & BalanceFields;

@Injectable()
export class InvestmentBalancesRepository extends TenantRepository<'InvestmentBalances'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'InvestmentBalances');
    }

    public async list(): Promise<BalanceRow[]> {
        return this.selectScoped().selectAll().orderBy('id', 'asc').execute();
    }

    public async findByReplaces(target: ReplacedTarget): Promise<BalanceRow | null> {
        return this.findOne({ replacesKind: target.kind, replacesId: target.id });
    }

    public async hasGroupTotal(group: BalanceGroup): Promise<boolean> {
        return (await this.findOne({ group, isGroupTotal: true })) !== null;
    }

    public async insert(undo: UndoBalanceDto, fields: BalanceInsert): Promise<BalanceRow> {
        return this.createRow({ ...fields, id: undo.balanceId, changeId: undo.changeId, companyId: this.companyId });
    }

    public async replaceGroup(group: BalanceGroup, changeId: string): Promise<BalanceRow[]> {
        return this.updateManyRows({ group }, { deletedAt: new Date(), changeId });
    }

    public async discard(undo: UndoBalanceDto): Promise<BalanceRow | null> {
        return this.updateRow(undo.balanceId, { deletedAt: new Date(), changeId: undo.changeId });
    }

    public async retireByReplaces(target: ReplacedTarget): Promise<void> {
        await this.updateManyRowsWithDeleted(
            { replacesKind: target.kind, replacesId: target.id },
            { deletedAt: new Date(), changeId: IdUtil.newId() }
        );
    }

    public async reverseWrite(undo: UndoBalanceDto, previous: BalanceFields | null): Promise<boolean> {
        const rows: BalanceRow[] = await this.updateManyRows(
            { id: undo.balanceId, changeId: undo.changeId },
            { ...(previous ?? { deletedAt: new Date() }), changeId: IdUtil.newId() }
        );
        return rows.length > 0;
    }

    public async restore(ids: string[], changeId: string): Promise<string[]> {
        if (ids.length === 0) {
            return [];
        }
        const rows: BalanceRow[] = await this.updateManyRowsWithDeleted(
            { id: ids, changeId },
            { deletedAt: null, changeId: IdUtil.newId() }
        );
        return rows.map((row: BalanceRow): string => row.id);
    }
}
