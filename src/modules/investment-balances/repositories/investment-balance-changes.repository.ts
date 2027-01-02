import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { BalanceChangeRow } from '../domain/investment-balances.types';
import { BalanceInverse, BalanceUndoRef } from '../validation/investment-balances.schemas';

@Injectable()
export class InvestmentBalanceChangesRepository extends TenantRepository<'InvestmentBalanceChanges'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'InvestmentBalanceChanges');
    }

    public async begin(undo: BalanceUndoRef): Promise<void> {
        const { balanceId, changeId } = undo;
        await this.upsertRow(
            { id: IdUtil.newId(), companyId: this.companyId, balanceId, changeId },
            { columns: ['companyId'], update: { balanceId, changeId, inverse: null, updatedAt: new Date() } }
        );
    }

    public async save(undo: BalanceUndoRef, inverse: BalanceInverse): Promise<void> {
        await this.updateManyRows({ changeId: undo.changeId }, { inverse: JSON.stringify(inverse) });
    }

    public async lockCompany(): Promise<BalanceChangeRow | undefined> {
        // eslint-disable-next-line local/repository-escape -- o advisory lock não tem linha nem tabela: serializa as escritas de saldos de uma company
        await this.rawSql`SELECT pg_advisory_xact_lock(hashtext(${'investment-balances:' + this.companyId}))`.execute(this.db);
        return this.selectScoped().selectAll().executeTakeFirst();
    }

    public async lock(undo: BalanceUndoRef): Promise<BalanceChangeRow | undefined> {
        return this.selectScoped()
            .selectAll()
            .where('changeId', '=', undo.changeId)
            .where('balanceId', '=', undo.balanceId)
            .forUpdate()
            .executeTakeFirst();
    }

    public async lockByChangeId(changeId: string): Promise<BalanceChangeRow | undefined> {
        return this.selectScoped().selectAll().where('changeId', '=', changeId).forUpdate().executeTakeFirst();
    }

    public async findByChangeId(changeId: string): Promise<BalanceChangeRow | null> {
        return this.findOne({ changeId });
    }

    public async consume(id: string): Promise<void> {
        await this.updateRow(id, { inverse: null });
    }
}
