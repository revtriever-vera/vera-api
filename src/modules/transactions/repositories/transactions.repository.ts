import { Injectable } from '@nestjs/common';
import { Expression, ExpressionBuilder, ExpressionWrapper, RawBuilder, SelectQueryBuilder, SqlBool } from 'kysely';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { DB } from '../../../core/database/generated/database.types';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { likePattern } from '../../../shared/utils/like.util';
import { firstDayOf, lastDayOf } from '../domain/calendar';
import {
    AccountDateRange,
    AccountStats,
    BANK_CONNECTION_SOURCES,
    BASE_CURRENCY,
    CategorizationOutcome,
    CategoryNet,
    COMPANY_LOCK_PREFIX,
    DateRange,
    DIRECTIONS,
    FILE_SOURCES,
    LedgerRange,
    LedgerRow,
    MonthlyCategoryNet,
    MonthRange,
    NewTransaction,
    Transaction,
    TransactionFilter,
    TransactionPatch,
    TransactionTotals,
    TRANSACTION_SOURCES,
    RULE_SCOPES,
    UncategorizedFilter,
    UncategorizedGroupMatch,
    UncategorizedGroupRow
} from '../domain/transactions.types';
import { toDateString } from '../domain/transaction.mapper';

type TransactionsDb = Pick<DB, 'Transactions'>;
type TransactionsQuery<O> = SelectQueryBuilder<TransactionsDb, 'Transactions', O>;
type TransactionsBuilder = ExpressionBuilder<TransactionsDb, 'Transactions'>;

export type RowSelection =
    | { readonly kind: 'matcher'; readonly matchType: string; readonly pattern: string; readonly appliesTo: string }
    | { readonly kind: 'rule'; readonly ruleId: string }
    | { readonly kind: 'category'; readonly categoryId: string };

export interface ExportCursor {
    readonly date: string;
    readonly id: string;
}

interface ActivitySpan {
    readonly accountId: string;
    readonly first: Date;
    readonly last: Date;
}

interface MonthlyCategoryRow {
    readonly month: string;
    readonly categoryId: string | null;
    readonly net: unknown;
    readonly outflow: unknown;
    readonly outflowCount: unknown;
    readonly total: unknown;
}

function numeric(value: unknown): number {
    return Number(value ?? 0);
}

function toMonthlyNet(row: MonthlyCategoryRow): MonthlyCategoryNet {
    return {
        month: row.month,
        categoryId: row.categoryId,
        netMinor: numeric(row.net),
        outflowMinor: numeric(row.outflow),
        outflowCount: numeric(row.outflowCount),
        transactionCount: numeric(row.total)
    };
}

interface CategoryNetRow {
    readonly categoryId: string | null;
    readonly net: unknown;
    readonly outflow: unknown;
}

function toCategoryNet(row: CategoryNetRow): CategoryNet {
    return { categoryId: row.categoryId, netMinor: numeric(row.net), outflowMinor: numeric(row.outflow) };
}

type CountRow = { total: string | number | bigint };

interface GroupRow {
    readonly counterpartyKey: string | null;
    readonly descriptionKey: string | null;
    readonly currency: string;
    readonly counterpartyName: string | null;
    readonly total: unknown;
    readonly amount: unknown;
    readonly exampleIds: string[];
}

function toGroupRow(row: GroupRow): UncategorizedGroupRow {
    return {
        counterpartyKey: row.counterpartyKey,
        descriptionKey: row.descriptionKey,
        currency: row.currency,
        counterpartyName: row.counterpartyName,
        count: numeric(row.total),
        amountMinor: numeric(row.amount),
        exampleIds: row.exampleIds
    };
}

@Injectable()
export class TransactionsRepository extends TenantRepository<'Transactions'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'Transactions');
    }

    public async findByExternalIds(accountId: string, externalIds: readonly string[]): Promise<Transaction[]> {
        if (externalIds.length === 0) {
            return [];
        }
        return this.scopedSelect().selectAll().where('accountId', '=', accountId).where('externalId', 'in', externalIds).execute();
    }

    public async findAbsorbing(accountId: string, externalIds: readonly string[]): Promise<Transaction[]> {
        if (externalIds.length === 0) {
            return [];
        }
        return this.scopedSelect().selectAll().where('accountId', '=', accountId).where('absorbedExternalId', 'in', externalIds).execute();
    }

    public async listProviderRows(accountId: string, fromDate: string, toDate: string): Promise<Transaction[]> {
        return this.inDateRange(this.scopedSelect().selectAll(), fromDate, toDate)
            .where('accountId', '=', accountId)
            .where('source', 'in', BANK_CONNECTION_SOURCES)
            .where('isSample', '=', false)
            .execute();
    }

    public async listFileRows(accountId: string, fromDate: string, toDate: string): Promise<Transaction[]> {
        return this.inDateRange(this.scopedSelect().selectAll(), fromDate, toDate)
            .where('accountId', '=', accountId)
            .where('source', 'in', FILE_SOURCES)
            .where('isSample', '=', false)
            .execute();
    }

    public async insertManyIfAbsent(rows: readonly NewTransaction[]): Promise<string[]> {
        if (rows.length === 0) {
            return [];
        }
        const inserted: { externalId: string }[] = await this.insertBuilder()
            .values(rows.map((row: NewTransaction): NewTransaction => ({ ...row, companyId: this.companyId })))
            .onConflict((conflict) => conflict.columns(['companyId', 'accountId', 'externalId']).where('deletedAt', 'is', null).doNothing())
            .returning('externalId')
            .execute();
        return inserted.map((row: { externalId: string }): string => row.externalId);
    }

    public async patch(id: string, patch: TransactionPatch): Promise<Transaction | null> {
        return this.updateRow(id, patch);
    }

    public async softDelete(id: string): Promise<Transaction | null> {
        return this.softDeleteRow(id);
    }

    public async markSuperseded(id: string, supersededById: string): Promise<Transaction | null> {
        return this.updateRow(id, { deletedAt: new Date(), supersededById });
    }

    public async markAbsorbed(id: string, absorbedExternalId: string, absorbedImportId: string | null): Promise<Transaction | null> {
        return this.updateRow(id, { absorbedExternalId, absorbedImportId });
    }

    public async countActive(): Promise<number> {
        const row: CountRow | undefined = await this.scopedSelect()
            .select((builder) => builder.fn.countAll().as('total'))
            .executeTakeFirst();
        return numeric(row?.total);
    }

    public async countReal(): Promise<number> {
        return this.countBySample(false);
    }

    public async hasReal(): Promise<boolean> {
        const row: { id: string } | undefined = await this.scopedSelect()
            .select('id')
            .where('isSample', '=', false)
            .where('source', '<>', TRANSACTION_SOURCES.sample)
            .limit(1)
            .executeTakeFirst();
        return row !== undefined;
    }

    public async hasAnyByAccountExcludingImport(accountId: string, excludedImportId: string): Promise<boolean> {
        const row: { id: string } | undefined = await this.scopedSelect()
            .select('id')
            .where('accountId', '=', accountId)
            .where((eb) => eb.or([eb('importId', 'is', null), eb('importId', '<>', excludedImportId)]))
            .limit(1)
            .executeTakeFirst();
        return row !== undefined;
    }

    public async companyIdsWithRealAcrossTenants(): Promise<string[]> {
        const rows: { companyId: string }[] = await this.selectSkipConstraint()
            .select('companyId')
            .distinct()
            .where('isSample', '=', false)
            .where('deletedAt', 'is', null)
            .execute();
        return rows.map((row: { companyId: string }): string => row.companyId);
    }

    public async countSamples(): Promise<number> {
        return this.countBySample(true);
    }

    public async softDeleteSamples(): Promise<number> {
        const removed: Transaction[] = await this.updateManyRows({ isSample: true }, { deletedAt: new Date() });
        return removed.length;
    }

    public async countUncategorizedOutgoing(): Promise<number> {
        return this.countUncategorized({ direction: DIRECTIONS.out, fromDate: null, toDate: null });
    }

    public async countUncategorized(filter: UncategorizedFilter): Promise<number> {
        const row: CountRow | undefined = await this.uncategorized(this.scopedSelect(), filter)
            .select((builder) => builder.fn.countAll().as('total'))
            .executeTakeFirst();
        return numeric(row?.total);
    }

    public async uncategorizedGroups(filter: UncategorizedFilter, examplesPerGroup: number): Promise<UncategorizedGroupRow[]> {
        const rows: GroupRow[] = await this.uncategorized(this.scopedSelect(), filter)
            .select((eb) => [
                'counterpartyKey',
                this.descriptionKey(eb).as('descriptionKey'),
                'currency',
                eb.fn.max('counterpartyName').as('counterpartyName'),
                eb.fn.countAll().as('total'),
                eb.fn.sum('amountMinor').as('amount'),
                this.newestIds(eb, examplesPerGroup).as('exampleIds')
            ])
            .groupBy((eb) => ['counterpartyKey', this.descriptionKey(eb), 'currency'])
            .execute();
        return rows.map(toGroupRow);
    }

    public async findUncategorizedOfGroup(match: UncategorizedGroupMatch): Promise<Transaction | null> {
        const row: Transaction | undefined = await this.uncategorized(this.scopedSelect().selectAll(), {
            direction: match.direction,
            fromDate: null,
            toDate: null
        })
            .where((eb) => this.groupCondition(eb, match))
            .orderBy('date', 'desc')
            .orderBy('id', 'desc')
            .limit(1)
            .executeTakeFirst();
        return row ?? null;
    }

    public async countUncategorizedOutgoingOfImport(importId: string): Promise<number> {
        const row: CountRow | undefined = await this.scopedSelect()
            .select((builder) => builder.fn.countAll().as('total'))
            .where('importId', '=', importId)
            .where('categoryId', 'is', null)
            .where('amountMinor', '<', '0')
            .executeTakeFirst();
        return numeric(row?.total);
    }

    public async listPage(filter: TransactionFilter, page: number, pageSize: number): Promise<Transaction[]> {
        return this.filtered(this.scopedSelect().selectAll(), filter)
            .orderBy('date', 'desc')
            .orderBy('id', 'desc')
            .limit(pageSize)
            .offset((page - 1) * pageSize)
            .execute();
    }

    public async listAfter(filter: TransactionFilter, cursor: ExportCursor | null, size: number): Promise<Transaction[]> {
        const query: TransactionsQuery<Transaction> = this.filtered(this.scopedSelect().selectAll(), filter);
        const ordered: TransactionsQuery<Transaction> = cursor === null ? query : query.where((eb) => this.afterCursor(eb, cursor));
        return ordered.orderBy('date', 'asc').orderBy('id', 'asc').limit(size).execute();
    }

    public async listByIds(ids: readonly string[]): Promise<Transaction[]> {
        if (ids.length === 0) {
            return [];
        }
        return this.scopedSelect().selectAll().where('id', 'in', ids).execute();
    }

    public async lockCompany(): Promise<void> {
        // eslint-disable-next-line local/repository-escape -- o advisory lock não tem linha nem tabela: serializa correções, reversões e desfazer de extratos da company
        await this.rawSql`SELECT pg_advisory_xact_lock(hashtext(${COMPANY_LOCK_PREFIX + this.companyId}))`.execute(this.db);
    }

    public async lockByIds(ids: readonly string[]): Promise<Transaction[]> {
        if (ids.length === 0) {
            return [];
        }
        return this.scopedSelect().selectAll().where('id', 'in', ids).orderBy('id', 'asc').forUpdate().execute();
    }

    public async lockByImport(importId: string): Promise<Transaction[]> {
        return this.scopedSelect().selectAll().where('importId', '=', importId).orderBy('id', 'asc').forUpdate().execute();
    }

    public async reassignImport(ids: readonly string[], importId: string): Promise<number> {
        if (ids.length === 0) {
            return 0;
        }
        const updated: Transaction[] = await this.updateManyRows({ id: [...ids] }, { importId });
        return updated.length;
    }

    public async totals(filter: TransactionFilter): Promise<TransactionTotals> {
        const row: { count: unknown; inMinor: unknown; outMinor: unknown } | undefined = await this.filtered(this.scopedSelect(), filter)
            .select((eb) => [
                eb.fn.countAll().as('count'),
                eb.fn.sum(eb.case().when('amountMinor', '>', '0').then(eb.ref('amountMinor')).else('0').end()).as('inMinor'),
                eb.fn.sum(eb.case().when('amountMinor', '<', '0').then(eb.ref('amountMinor')).else('0').end()).as('outMinor')
            ])
            .executeTakeFirst();
        return { count: numeric(row?.count), inMinor: numeric(row?.inMinor), outMinor: numeric(row?.outMinor) };
    }

    public async statsByAccount(accountIds: readonly string[]): Promise<AccountStats[]> {
        if (accountIds.length === 0) {
            return [];
        }
        const rows: { accountId: string; total: unknown; lastDate: Date | null }[] = await this.scopedSelect()
            .select((eb) => ['accountId', eb.fn.countAll().as('total'), eb.fn.max('date').as('lastDate')])
            .where('accountId', 'in', accountIds)
            .groupBy('accountId')
            .execute();
        return rows.map((row: { accountId: string; total: unknown; lastDate: Date | null }): AccountStats => ({
            accountId: row.accountId,
            transactionCount: numeric(row.total),
            lastTransactionDate: row.lastDate === null ? null : toDateString(row.lastDate)
        }));
    }

    public async ledgerRows(range: LedgerRange, realOnly: boolean): Promise<LedgerRow[]> {
        return this.inDateRange(this.ledgerQuery(realOnly), range.fromDate, range.toDate)
            .where((eb) => this.ledgerCondition(eb, range))
            .select(['id', 'accountId', 'date', 'amountMinor', 'description', 'normalizedDescription', 'counterpartyKey', 'categoryId'])
            .orderBy('date')
            .orderBy('id')
            .execute();
    }

    public async activitySpans(month: string, realOnly: boolean): Promise<AccountDateRange[]> {
        const rows: ActivitySpan[] = await this.ledgerQuery(realOnly)
            .select((eb) => ['accountId', eb.fn.min('date').as('first'), eb.fn.max('date').as('last')])
            .groupBy('accountId')
            .having((eb) => eb(eb.fn.min('date'), '<=', this.day(eb, lastDayOf(month))))
            .execute();
        return rows.map(({ accountId, first, last }: ActivitySpan): AccountDateRange => ({
            accountId,
            fromDate: toDateString(first),
            toDate: toDateString(last)
        }));
    }

    private ledgerCondition(eb: TransactionsBuilder, range: LedgerRange): Expression<SqlBool> {
        const debits: Expression<SqlBool>[] = [eb('categoryId', 'is', null)];
        if (range.paymentCategoryId !== null) {
            debits.push(eb('categoryId', '=', range.paymentCategoryId));
        }
        const include: Expression<SqlBool>[] = [
            eb.and([eb('date', '>=', this.day(eb, range.local.fromDate)), eb('date', '<=', this.day(eb, range.local.toDate))]),
            eb.and([eb('amountMinor', '<', '0'), eb.or(debits)])
        ];
        if (range.cardIds.length > 0) {
            include.push(eb('accountId', 'in', range.cardIds));
        }
        if (range.firstBankDate !== null) {
            include.push(eb('date', '=', this.day(eb, range.firstBankDate)));
        }
        return eb.or(include);
    }

    private ledgerQuery(realOnly: boolean): TransactionsQuery<object> {
        const query: TransactionsQuery<object> = this.scopedSelect().where('currency', '=', BASE_CURRENCY);
        if (realOnly) {
            return query.where('isSample', '=', false).where('source', '<>', TRANSACTION_SOURCES.sample);
        }
        return query.where((eb) => eb.or([eb('isSample', '=', true), eb('source', '=', TRANSACTION_SOURCES.sample)]));
    }

    public async monthlyNetByCategory(range: MonthRange): Promise<MonthlyCategoryNet[]> {
        const rows: MonthlyCategoryRow[] = await this.monthlyFlowRows(range);
        return rows.map(toMonthlyNet);
    }

    public async realNetByCategoryBetween(range: DateRange): Promise<CategoryNet[]> {
        const rows: CategoryNetRow[] = await this.inDateRange(this.scopedSelect(), range.fromDate, range.toDate)
            .select((eb) => [
                'categoryId',
                eb.fn.sum('amountMinor').as('net'),
                eb.fn.sum('amountMinor').filterWhere('amountMinor', '<', '0').as('outflow')
            ])
            .where('currency', '=', BASE_CURRENCY)
            .where('isSample', '=', false)
            .groupBy('categoryId')
            .execute();
        return rows.map(toCategoryNet);
    }

    public async latestRealDateUntil(toDate: string): Promise<string | null> {
        const row: { lastDate: Date | null } | undefined = await this.scopedSelect()
            .select((eb) => eb.fn.max('date').as('lastDate'))
            .where('isSample', '=', false)
            .where((eb) => eb('date', '<=', this.day(eb, toDate)))
            .executeTakeFirst();
        const lastDate: Date | null = row?.lastDate ?? null;
        return lastDate === null ? null : toDateString(lastDate);
    }

    public async monthsWithData(range: MonthRange): Promise<string[]> {
        const month: RawBuilder<string> = this.rawSql<string>`to_char("date", 'YYYY-MM')`;
        const rows: { month: string }[] = await this.inMonths(this.scopedSelect(), range)
            .select(month.as('month'))
            .where('currency', '=', BASE_CURRENCY)
            .distinct()
            .orderBy(month)
            .execute();
        return rows.map((row: { month: string }): string => row.month);
    }

    public async countOtherCurrencies(month: string): Promise<number> {
        const row: { total: unknown } | undefined = await this.inMonths(this.scopedSelect(), { fromMonth: month, toMonth: month })
            .select((eb) => eb.fn.countAll().as('total'))
            .where('currency', '<>', BASE_CURRENCY)
            .executeTakeFirst();
        return numeric(row?.total);
    }

    public async softDeleteByAccounts(accountIds: readonly string[]): Promise<number> {
        const removed: Transaction[] = await this.updateManyRows({ accountId: [...accountIds] }, { deletedAt: new Date() });
        return removed.length;
    }

    public async softDeleteByImport(importId: string): Promise<number> {
        const removed: Transaction[] = await this.updateManyRows({ importId }, { deletedAt: new Date() });
        return removed.length;
    }

    public async softDeleteByIds(ids: readonly string[]): Promise<number> {
        if (ids.length === 0) {
            return 0;
        }
        const removed: Transaction[] = await this.updateManyRows({ id: [...ids] }, { deletedAt: new Date() });
        return removed.length;
    }

    public async clearAbsorbedByImport(importId: string): Promise<number> {
        const cleared: Transaction[] = await this.updateManyRows(
            { absorbedImportId: importId },
            { absorbedExternalId: null, absorbedImportId: null }
        );
        return cleared.length;
    }

    public async selectBatch(selection: RowSelection, afterId: string | null, size: number, includeUser: boolean): Promise<Transaction[]> {
        const query: TransactionsQuery<Transaction> = this.selected(this.scopedSelect().selectAll(), selection, includeUser);
        const paged: TransactionsQuery<Transaction> = afterId === null ? query : query.where('id', '>', afterId);
        return paged.orderBy('id').limit(size).execute();
    }

    public async countSelection(selection: RowSelection, includeUser: boolean): Promise<number> {
        const row: { total: unknown } | undefined = await this.selected(this.scopedSelect(), selection, includeUser)
            .select((eb) => eb.fn.countAll().as('total'))
            .executeTakeFirst();
        return numeric(row?.total);
    }

    public async applyOutcome(ids: readonly string[], outcome: CategorizationOutcome): Promise<number> {
        const updated: Transaction[] = await this.updateManyRows(
            { id: [...ids] },
            { categoryId: outcome.categoryId, categorySource: outcome.source, ruleId: outcome.ruleId }
        );
        return updated.length;
    }

    public async moveCategory(ids: readonly string[], categoryId: string): Promise<number> {
        const updated: Transaction[] = await this.updateManyRows({ id: [...ids] }, { categoryId, ruleId: null });
        return updated.length;
    }

    public newId(): string {
        return IdUtil.newId();
    }

    private async countBySample(isSample: boolean): Promise<number> {
        const row: CountRow | undefined = await this.scopedSelect()
            .select((builder) => builder.fn.countAll().as('total'))
            .where('isSample', '=', isSample)
            .executeTakeFirst();
        return numeric(row?.total);
    }

    private uncategorized<O>(query: TransactionsQuery<O>, filter: UncategorizedFilter): TransactionsQuery<O> {
        const ranged: TransactionsQuery<O> =
            filter.fromDate === null || filter.toDate === null ? query : this.inDateRange(query, filter.fromDate, filter.toDate);
        return ranged
            .where('categoryId', 'is', null)
            .where('isSample', '=', false)
            .where((eb) => eb.and(this.directionConditions(eb, { fromDate: '', toDate: '', direction: filter.direction })));
    }

    private descriptionKey(eb: TransactionsBuilder): ExpressionWrapper<TransactionsDb, 'Transactions', string | null> {
        return eb.case().when('counterpartyKey', 'is', null).then(eb.ref('normalizedDescription')).end();
    }

    private newestIds(eb: TransactionsBuilder, limit: number): RawBuilder<string[]> {
        const ids: Expression<string[]> = eb.fn.agg<string[]>('array_agg', ['id']).orderBy('date', 'desc').orderBy('id', 'desc');
        return this.rawSql<string[]>`(${ids})[1:${limit}::int]`;
    }

    private groupCondition(eb: TransactionsBuilder, match: UncategorizedGroupMatch): Expression<SqlBool> {
        if (match.scope === RULE_SCOPES.counterparty) {
            return eb('counterpartyKey', '=', match.key);
        }
        return eb.and([eb('counterpartyKey', 'is', null), eb('normalizedDescription', '=', match.key)]);
    }

    private scopedSelect(): TransactionsQuery<object> {
        return this.selectScoped();
    }

    private inDateRange<O>(query: TransactionsQuery<O>, fromDate: string, toDate: string): TransactionsQuery<O> {
        return query.where((eb) => eb.and([eb('date', '>=', this.day(eb, fromDate)), eb('date', '<=', this.day(eb, toDate))]));
    }

    private async monthlyFlowRows(range: MonthRange): Promise<MonthlyCategoryRow[]> {
        const month: RawBuilder<string> = this.rawSql<string>`to_char("date", 'YYYY-MM')`;
        return this.inMonths(this.scopedSelect(), range)
            .select((eb) => [
                month.as('month'),
                'categoryId',
                eb.fn.sum('amountMinor').as('net'),
                eb.fn.sum('amountMinor').filterWhere('amountMinor', '<', '0').as('outflow'),
                eb.fn.countAll().filterWhere('amountMinor', '<', '0').as('outflowCount'),
                eb.fn.countAll().as('total')
            ])
            .where('currency', '=', BASE_CURRENCY)
            .groupBy([month, 'categoryId'])
            .orderBy(month)
            .execute();
    }

    private inMonths<O>(query: TransactionsQuery<O>, range: MonthRange): TransactionsQuery<O> {
        return this.inDateRange(query, firstDayOf(range.fromMonth), lastDayOf(range.toMonth));
    }

    private day(eb: TransactionsBuilder, value: string): Expression<Date> {
        return eb.cast<Date>(eb.val(value), 'date');
    }

    private afterCursor(eb: TransactionsBuilder, cursor: ExportCursor): Expression<SqlBool> {
        const day: Expression<Date> = this.day(eb, cursor.date);
        return eb.or([eb('date', '>', day), eb.and([eb('date', '=', day), eb('id', '>', cursor.id)])]);
    }

    private filtered<O>(query: TransactionsQuery<O>, filter: TransactionFilter): TransactionsQuery<O> {
        return this.inDateRange(query, filter.fromDate, filter.toDate).where((eb) => eb.and(this.scalarConditions(eb, filter)));
    }

    private scalarConditions(eb: TransactionsBuilder, filter: TransactionFilter): Expression<SqlBool>[] {
        const conditions: Expression<SqlBool>[] = [];
        if (filter.accountId !== undefined) {
            conditions.push(eb('accountId', '=', filter.accountId));
        }
        if (filter.categoryId !== undefined) {
            conditions.push(eb('categoryId', '=', filter.categoryId));
        }
        if (filter.uncategorized === true) {
            conditions.push(eb('categoryId', 'is', null));
        }
        if (filter.excludeSamples === true) {
            conditions.push(eb('isSample', '=', false));
        }
        return [...conditions, ...this.directionConditions(eb, filter), ...this.searchConditions(eb, filter)];
    }

    private directionConditions(eb: TransactionsBuilder, filter: TransactionFilter): Expression<SqlBool>[] {
        if (filter.direction === undefined) {
            return [];
        }
        return [filter.direction === DIRECTIONS.out ? eb('amountMinor', '<', '0') : eb('amountMinor', '>', '0')];
    }

    private searchConditions(eb: TransactionsBuilder, filter: TransactionFilter): Expression<SqlBool>[] {
        if (filter.search === undefined) {
            return [];
        }
        const pattern: string = likePattern(filter.search);
        return [eb.or([eb('normalizedDescription', 'ilike', pattern), eb('counterpartyName', 'ilike', pattern)])];
    }

    private selected<O>(query: TransactionsQuery<O>, selection: RowSelection, includeUser: boolean): TransactionsQuery<O> {
        const scoped: TransactionsQuery<O> = includeUser ? query : query.where('categorySource', '<>', 'user');
        if (selection.kind === 'rule') {
            return scoped.where('ruleId', '=', selection.ruleId);
        }
        if (selection.kind === 'category') {
            return scoped.where('categoryId', '=', selection.categoryId);
        }
        return scoped.where((eb) => eb.and(this.matcherConditions(eb, selection)));
    }

    private matcherConditions(eb: TransactionsBuilder, selection: Extract<RowSelection, { kind: 'matcher' }>): Expression<SqlBool>[] {
        const text: Expression<SqlBool> =
            selection.matchType === 'counterparty'
                ? eb('counterpartyKey', '=', selection.pattern)
                : this.descriptionCondition(eb, selection.matchType, selection.pattern);
        return [text, ...this.appliesToConditions(eb, selection.appliesTo)];
    }

    private descriptionCondition(eb: TransactionsBuilder, matchType: string, pattern: string): Expression<SqlBool> {
        return matchType === 'contains'
            ? eb('normalizedDescription', 'ilike', likePattern(pattern))
            : eb('normalizedDescription', '=', pattern);
    }

    private appliesToConditions(eb: TransactionsBuilder, appliesTo: string): Expression<SqlBool>[] {
        if (appliesTo === 'out') {
            return [eb('amountMinor', '<', '0')];
        }
        return appliesTo === 'in' ? [eb('amountMinor', '>', '0')] : [];
    }
}
