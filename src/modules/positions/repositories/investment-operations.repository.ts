import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { DateUtil } from '../../../shared/utils/date.util';
import { IdUtil } from '../../../shared/utils/id.util';
import { OrderBy } from '../../../shared/pagination/pagination.types';
import { InvestmentOperation, MAX_OPERATIONS_PER_IMPORT, NewInvestmentOperation } from '../domain/investment-operations.types';

export type CreateOperationData = Omit<NewInvestmentOperation, 'id' | 'companyId'>;

const ORDER_BY_DAY: readonly OrderBy[] = [
    { property: 'tradeDate', direction: 'asc' },
    { property: 'lineNumber', direction: 'asc' }
];

const ORDER_BY_ID: readonly OrderBy[] = [{ property: 'id', direction: 'asc' }];

@Injectable()
export class InvestmentOperationsRepository extends TenantRepository<'InvestmentOperations'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'InvestmentOperations');
    }

    public async insertMany(data: readonly CreateOperationData[]): Promise<InvestmentOperation[]> {
        const rows: NewInvestmentOperation[] = data.map((row: CreateOperationData): NewInvestmentOperation => ({
            id: IdUtil.newId(),
            companyId: this.companyId,
            ...row
        }));
        return this.createManyRows(rows);
    }

    public async findByFingerprints(fingerprints: readonly string[]): Promise<InvestmentOperation[]> {
        if (fingerprints.length === 0) {
            return [];
        }
        return this.findMany({ fingerprint: fingerprints }, { limit: MAX_OPERATIONS_PER_IMPORT });
    }

    public async listByImport(importId: string): Promise<InvestmentOperation[]> {
        return this.findMany({ importId }, { limit: MAX_OPERATIONS_PER_IMPORT, orderBy: ORDER_BY_DAY });
    }

    public async listAll(): Promise<InvestmentOperation[]> {
        return this.findMany({}, { limit: MAX_OPERATIONS_PER_IMPORT, orderBy: ORDER_BY_DAY });
    }

    public async listPage(offset: number, limit: number): Promise<InvestmentOperation[]> {
        return this.findMany({}, { limit, offset, orderBy: [...ORDER_BY_DAY, { property: 'id', direction: 'asc' }] });
    }

    public async listTradedBetween(from: string, to: string): Promise<InvestmentOperation[]> {
        return this.selectScoped()
            .selectAll()
            .where('deletedAt', 'is', null)
            .where('tradeDate', '>=', this.rawSql<Date>`${from}::date`)
            .where('tradeDate', '<=', this.rawSql<Date>`${to}::date`)
            .orderBy('tradeDate', 'asc')
            .orderBy('lineNumber', 'asc')
            .limit(MAX_OPERATIONS_PER_IMPORT)
            .execute();
    }

    public async listPageAfter(afterId: string | null, limit: number): Promise<InvestmentOperation[]> {
        return this.findMany(afterId === null ? {} : { id: { '>': afterId } }, { limit, orderBy: ORDER_BY_ID });
    }

    public async listKindTradedBetween(kind: string, from: string, to: string): Promise<InvestmentOperation[]> {
        return this.selectScoped()
            .selectAll()
            .where('deletedAt', 'is', null)
            .where('kind', '=', kind)
            .where('tradeDate', '>=', this.rawSql<Date>`${from}::date`)
            .where('tradeDate', '<=', this.rawSql<Date>`${to}::date`)
            .orderBy('tradeDate', 'asc')
            .orderBy('lineNumber', 'asc')
            .limit(MAX_OPERATIONS_PER_IMPORT)
            .execute();
    }

    public async firstTradeDate(): Promise<string | null> {
        const row: { first: string | Date | null } | undefined = await this.selectScoped()
            .select((builder) => builder.fn.min('tradeDate').as('first'))
            .where('deletedAt', 'is', null)
            .executeTakeFirst();
        return row?.first === null || row?.first === undefined ? null : DateUtil.onlyLocalDateString(new Date(row.first));
    }

    public async firstKindTradeDate(kind: string): Promise<string | null> {
        const row: { first: string | Date | null } | undefined = await this.selectScoped()
            .select((builder) => builder.fn.min('tradeDate').as('first'))
            .where('deletedAt', 'is', null)
            .where('kind', '=', kind)
            .executeTakeFirst();
        return row?.first === null || row?.first === undefined ? null : DateUtil.onlyLocalDateString(new Date(row.first));
    }

    public async hasAny(): Promise<boolean> {
        return (await this.findMany({}, { limit: 1 })).length > 0;
    }

    public async listMovesTradedAfter(assetId: string, holderUserId: string | null, after: string): Promise<InvestmentOperation[]> {
        return this.selectScoped()
            .selectAll()
            .where('deletedAt', 'is', null)
            .where('assetId', '=', assetId)
            .where('holderUserId', holderUserId === null ? 'is' : '=', holderUserId)
            .where('appliedToPosition', '=', true)
            .where('tradeDate', '>', this.rawSql<Date>`${after}::date`)
            .orderBy('tradeDate', 'asc')
            .orderBy('lineNumber', 'asc')
            .limit(MAX_OPERATIONS_PER_IMPORT)
            .execute();
    }

    public async listCreatedAfter(assetIds: readonly string[], after: Date): Promise<InvestmentOperation[]> {
        return this.findMany(
            { assetId: assetIds, createdAt: { '>': after } },
            { limit: MAX_OPERATIONS_PER_IMPORT, orderBy: [{ property: 'createdAt', direction: 'asc' }] }
        );
    }

    public async countByImports(importIds: readonly string[]): Promise<Map<string, number>> {
        if (importIds.length === 0) {
            return new Map();
        }
        const rows: { importId: string; total: string | number | bigint }[] = await this.selectScoped()
            .select(['importId', (builder) => builder.fn.countAll().as('total')])
            .where('deletedAt', 'is', null)
            .where('importId', 'in', importIds)
            .groupBy('importId')
            .execute();
        return new Map(rows.map((row): [string, number] => [row.importId, Number(row.total)]));
    }

    public async latestTradeDates(assetIds: readonly string[], holderUserId: string | null): Promise<Map<string, string>> {
        if (assetIds.length === 0) {
            return new Map();
        }
        const rows: { assetId: string; latest: string | Date }[] = await this.selectScoped()
            .select(['assetId', (builder) => builder.fn.max('tradeDate').as('latest')])
            .where('deletedAt', 'is', null)
            .where('assetId', 'in', assetIds)
            .where('holderUserId', holderUserId === null ? 'is' : '=', holderUserId)
            .groupBy('assetId')
            .execute();
        return new Map(
            rows.map((row: { assetId: string; latest: string | Date }): [string, string] => [
                row.assetId,
                DateUtil.onlyLocalDateString(new Date(row.latest))
            ])
        );
    }

    public async softDeleteByImport(importId: string): Promise<number> {
        return (await this.updateManyRows({ importId }, { deletedAt: new Date() })).length;
    }

    public async releaseHolder(userId: string): Promise<number> {
        return (await this.updateManyRows({ holderUserId: userId }, { holderUserId: null })).length;
    }
}
