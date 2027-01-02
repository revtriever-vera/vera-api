import { Injectable } from '@nestjs/common';
import type { Expression, ExpressionBuilder, SqlBool } from 'kysely';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { Page } from '../../../shared/pagination/pagination.types';
import { IdUtil } from '../../../shared/utils/id.util';
import { toDateString } from '../domain/transaction.mapper';
import { firstDayOf, lastDayOf } from '../domain/calendar';
import {
    AccountDateRange,
    DateRange,
    IMPORT_STATUSES,
    ImportsDb,
    MonthImportActivity,
    NewTransactionImport,
    TransactionImport
} from '../domain/transactions.types';

function overlapsMonth(eb: ExpressionBuilder<ImportsDb, 'TransactionImports'>, month: string): Expression<SqlBool> {
    const first: Expression<Date> = eb.cast<Date>(eb.val(firstDayOf(month)), 'date');
    const last: Expression<Date> = eb.cast<Date>(eb.val(lastDayOf(month)), 'date');
    const observed: Expression<SqlBool> = eb.and([eb('periodStart', '<=', last), eb('periodEnd', '>=', first)]);
    const declared: Expression<SqlBool> = eb.and([eb('declaredPeriodStart', '<=', last), eb('declaredPeriodEnd', '>=', first)]);
    return eb.or([observed, declared]);
}

type DeclaredPeriod = Pick<TransactionImport, 'accountId' | 'declaredPeriodStart' | 'declaredPeriodEnd'>;

interface ImportPeriodRow {
    readonly id: string;
    readonly periodStart: Date | null;
    readonly periodEnd: Date | null;
}

function periodsOf(rows: readonly ImportPeriodRow[]): Map<string, DateRange> {
    const periods: Map<string, DateRange> = new Map<string, DateRange>();
    for (const row of rows) {
        if (row.periodStart !== null && row.periodEnd !== null) {
            periods.set(row.id, { fromDate: toDateString(row.periodStart), toDate: toDateString(row.periodEnd) });
        }
    }
    return periods;
}

const ACTIVE_IMPORT_STATUSES: readonly string[] = [IMPORT_STATUSES.processing, IMPORT_STATUSES.completed];

type CreateImportData = Pick<
    NewTransactionImport,
    | 'accountId'
    | 'format'
    | 'channel'
    | 'fileName'
    | 'fileSha256'
    | 'rows'
    | 'periodStart'
    | 'periodEnd'
    | 'isSample'
    | 'status'
    | 'declaredPeriodStart'
    | 'declaredPeriodEnd'
    | 'ledgerBalanceMinor'
    | 'ledgerBalanceDate'
    | 'createdAccount'
    | 'filledNumberLast4'
>;
type FinishImportData = Pick<TransactionImport, 'inserted' | 'duplicates' | 'rejected' | 'status'>;

@Injectable()
export class TransactionImportsRepository extends TenantRepository<'TransactionImports'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'TransactionImports');
    }

    public async create(data: CreateImportData): Promise<TransactionImport> {
        const recordedAt: Date = new Date();
        return this.createRow({ id: IdUtil.newId(), companyId: this.companyId, ...data, createdAt: recordedAt, updatedAt: recordedAt });
    }

    public async finish(id: string, data: FinishImportData): Promise<TransactionImport | null> {
        if (data.status === IMPORT_STATUSES.failed) {
            return this.updateRow(id, data);
        }
        const row: TransactionImport | null = await this.lockById(id);
        if (row === null) {
            return null;
        }
        if (row.status !== IMPORT_STATUSES.processing) {
            return row;
        }
        const received: number = row.inserted;
        return this.updateRow(id, {
            inserted: data.inserted + received,
            duplicates: Math.max(0, data.duplicates - received),
            rejected: data.rejected,
            status: data.status
        });
    }

    public async markUndone(id: string): Promise<TransactionImport | null> {
        return this.updateRow(id, { status: IMPORT_STATUSES.undone });
    }

    public async page(page: number, pageSize: number): Promise<Page<TransactionImport>> {
        return this.findAllPaginated({ page, pageSize, orderBy: [{ property: 'createdAt', direction: 'desc' }] });
    }

    public async countCompleted(): Promise<number> {
        const row: { total: string | number | bigint } | undefined = await this.selectScoped()
            .select((builder) => builder.fn.countAll().as('total'))
            .where('status', '=', IMPORT_STATUSES.completed)
            .where('inserted', '>', 0)
            .where('isSample', '=', false)
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async findCompletedByHash(fileSha256: string): Promise<TransactionImport | null> {
        const row: TransactionImport | undefined = await this.selectScoped()
            .selectAll()
            .where('status', '=', IMPORT_STATUSES.completed)
            .where('isSample', '=', false)
            .where('fileSha256', '=', fileSha256)
            .orderBy('createdAt', 'desc')
            .limit(1)
            .executeTakeFirst();
        return row ?? null;
    }

    public async declaredPeriods(month: string): Promise<AccountDateRange[]> {
        const rows: DeclaredPeriod[] = await this.selectScoped()
            .select(['accountId', 'declaredPeriodStart', 'declaredPeriodEnd'])
            .where('isSample', '=', false)
            .where('status', '=', IMPORT_STATUSES.completed)
            .where((eb) => eb('declaredPeriodStart', '<=', eb.cast<Date>(eb.val(lastDayOf(month)), 'date')))
            .where((eb) => eb('declaredPeriodEnd', '>=', eb.cast<Date>(eb.val(firstDayOf(month)), 'date')))
            .execute();
        return rows.flatMap(({ accountId, declaredPeriodStart, declaredPeriodEnd }: DeclaredPeriod): AccountDateRange[] => {
            if (declaredPeriodStart === null || declaredPeriodEnd === null) {
                return [];
            }
            return [{ accountId, fromDate: toDateString(declaredPeriodStart), toDate: toDateString(declaredPeriodEnd) }];
        });
    }

    public async monthActivity(month: string): Promise<MonthImportActivity> {
        return this.selectScoped()
            .where('isSample', '=', false)
            .where((eb) => overlapsMonth(eb, month))
            .select((eb) => [
                eb.fn.max<Date | null>('updatedAt').filterWhere('status', '=', IMPORT_STATUSES.undone).as('latestUndo'),
                eb.fn.max<Date | null>('createdAt').filterWhere('status', '=', IMPORT_STATUSES.completed).as('latestUpload')
            ])
            .executeTakeFirstOrThrow();
    }

    public async latestUndos(months: readonly string[]): Promise<Record<string, Date | null>> {
        return this.selectScoped()
            .where('isSample', '=', false)
            .where('status', '=', IMPORT_STATUSES.undone)
            .select((eb) =>
                months.map((month: string) => eb.fn.max<Date | null>('updatedAt').filterWhere(overlapsMonth(eb, month)).as(month))
            )
            .executeTakeFirstOrThrow();
    }

    public async findPeriodsByIds(ids: readonly string[]): Promise<Map<string, DateRange>> {
        if (ids.length === 0) {
            return new Map<string, DateRange>();
        }
        const rows: ImportPeriodRow[] = await this.selectScoped()
            .select(['id', 'periodStart', 'periodEnd'])
            .where('id', 'in', ids)
            .execute();
        return periodsOf(rows);
    }

    public async listActiveIdsByAccount(accountId: string): Promise<string[]> {
        const rows: { id: string }[] = await this.selectScoped()
            .select('id')
            .where('accountId', '=', accountId)
            .where('status', 'in', ACTIVE_IMPORT_STATUSES)
            .execute();
        return rows.map((row: { id: string }): string => row.id);
    }

    public async hasActiveByAccountExcluding(accountId: string, excludedIds: readonly string[]): Promise<boolean> {
        const row: { id: string } | undefined = await this.selectScoped()
            .select('id')
            .where('accountId', '=', accountId)
            .where('status', 'in', ACTIVE_IMPORT_STATUSES)
            .$if(excludedIds.length > 0, (builder) => builder.where('id', 'not in', excludedIds))
            .limit(1)
            .executeTakeFirst();
        return row !== undefined;
    }

    public async findEarliestActiveExcluding(accountId: string, excludedIds: readonly string[]): Promise<TransactionImport | null> {
        const row: TransactionImport | undefined = await this.selectScoped()
            .selectAll()
            .where('accountId', '=', accountId)
            .where('status', 'in', ACTIVE_IMPORT_STATUSES)
            .$if(excludedIds.length > 0, (builder) => builder.where('id', 'not in', excludedIds))
            .orderBy('createdAt', 'asc')
            .orderBy('id', 'asc')
            .limit(1)
            .executeTakeFirst();
        return row ?? null;
    }

    public async findEarliestActiveAfter(accountId: string, createdAt: Date, afterId: string): Promise<TransactionImport | null> {
        const row: TransactionImport | undefined = await this.selectScoped()
            .selectAll()
            .where('accountId', '=', accountId)
            .where('status', 'in', ACTIVE_IMPORT_STATUSES)
            .where((eb) => eb.or([eb('createdAt', '>', createdAt), eb.and([eb('createdAt', '=', createdAt), eb('id', '>', afterId)])]))
            .orderBy('createdAt', 'asc')
            .orderBy('id', 'asc')
            .limit(1)
            .executeTakeFirst();
        return row ?? null;
    }

    public async markCreatedAccount(id: string): Promise<void> {
        await this.updateRow(id, { createdAccount: true });
    }

    public async setFilledNumberLast4IfEmpty(id: string, numberLast4: string): Promise<void> {
        await this.updateManyRows({ id, filledNumberLast4: null }, { filledNumberLast4: numberLast4 });
    }

    public async receiveHandedOverRows(id: string, count: number): Promise<void> {
        if (count <= 0) {
            return;
        }
        const row: TransactionImport | null = await this.lockById(id);
        if (row === null) {
            return;
        }
        await this.updateRow(id, {
            inserted: row.inserted + count,
            duplicates: Math.max(0, row.duplicates - count)
        });
    }

    public async listRealPage(offset: number, size: number): Promise<TransactionImport[]> {
        return this.findMany(
            { isSample: false },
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

    public async softDeleteSamples(): Promise<TransactionImport[]> {
        return this.updateManyRows({ isSample: true }, { deletedAt: new Date() });
    }

    public async softDeleteByAccounts(accountIds: readonly string[]): Promise<TransactionImport[]> {
        return this.updateManyRows({ accountId: [...accountIds] }, { deletedAt: new Date() });
    }

    private async lockById(id: string): Promise<TransactionImport | null> {
        const row: TransactionImport | undefined = await this.selectScoped()
            .selectAll()
            .where('id', '=', id)
            .forUpdate()
            .executeTakeFirst();
        return row ?? null;
    }
}
