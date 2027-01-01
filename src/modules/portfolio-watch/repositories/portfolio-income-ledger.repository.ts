import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { DateUtil } from '../../../shared/utils/date.util';
import { IdUtil } from '../../../shared/utils/id.util';
import { IncomeLedgerEntry, IncomeLedgerRow, LEDGER_MONTH_LIMIT, PRUNE_BATCH } from '../domain/portfolio-watch.types';

@Injectable()
export class PortfolioIncomeLedgerRepository extends TenantRepository<'PortfolioIncomeLedger'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'PortfolioIncomeLedger');
    }

    public async recordIfAbsent(entry: IncomeLedgerEntry): Promise<boolean> {
        const row: { id: string } | undefined = await this.insertBuilder()
            .values({ id: IdUtil.newId(), companyId: this.companyId, ...entry })
            .onConflict((conflict) => conflict.columns(['companyId', 'eventId']).where('deletedAt', 'is', null).doNothing())
            .returning('id')
            .executeTakeFirst();
        return row !== undefined;
    }

    public async listPaidBetween(from: string, to: string): Promise<IncomeLedgerRow[]> {
        return this.selectScoped()
            .selectAll()
            .where('deletedAt', 'is', null)
            .where('paymentDate', '>=', this.rawSql<Date>`${from}::date`)
            .where('paymentDate', '<=', this.rawSql<Date>`${to}::date`)
            .limit(LEDGER_MONTH_LIMIT)
            .execute();
    }

    public async firstPaymentDate(): Promise<string | null> {
        const row: { first: string | Date | null } | undefined = await this.selectScoped()
            .select((builder) => builder.fn.min('paymentDate').as('first'))
            .where('deletedAt', 'is', null)
            .executeTakeFirst();
        return row?.first === null || row?.first === undefined ? null : DateUtil.onlyLocalDateString(new Date(row.first));
    }

    public async eraseAll(): Promise<number> {
        return this.hardDeleteWhere({}, PRUNE_BATCH);
    }

    public async hasAny(): Promise<boolean> {
        const row: { id: string } | undefined = await this.selectScoped().select('id').limit(1).executeTakeFirst();
        return row !== undefined;
    }

    public async listPage(offset: number, limit: number): Promise<IncomeLedgerRow[]> {
        return this.findMany(
            {},
            {
                limit,
                offset,
                orderBy: [
                    { property: 'createdAt', direction: 'asc' },
                    { property: 'id', direction: 'asc' }
                ]
            }
        );
    }
}
