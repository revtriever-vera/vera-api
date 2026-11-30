import { Injectable } from '@nestjs/common';
import {
    DeleteResult,
    Expression,
    ExpressionBuilder,
    Kysely,
    OnConflictDatabase,
    OnConflictTables,
    RawBuilder,
    SelectQueryBuilder,
    SqlBool
} from 'kysely';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { MissingTenantContextError } from '../../../core/database/database.errors';
import { BareGlobalRepository } from '../../../core/database/repositories/bare-global.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import {
    ASSET_STATUSES,
    Asset,
    AssetLogo,
    AssetSearchCriteria,
    AssetsDatabase,
    AssetStatus,
    AssetWrite,
    CatalogMarket,
    OwnAssetInput,
    OwnAssetReferencesDatabase,
    OwnAssetReferencingTable,
    StatusCount,
    StoredAssetState
} from '../domain/catalog.types';
import { ownAssetWriteOf } from '../domain/own-asset';

const UPSERT_CHUNK: number = 500;

export const OWN_ASSET_REFERENCING_TABLES: readonly OwnAssetReferencingTable[] = [
    'AssetQuotes',
    'QuoteFetchFailures',
    'PortfolioEvents',
    'AssetIssuerLinks'
];

const ASSET_COLUMNS: readonly AssetColumn[] = [
    'id',
    'companyId',
    'market',
    'externalId',
    'symbol',
    'name',
    'kind',
    'typeGroup',
    'suggestedClassKey',
    'dollarExposure',
    'currency',
    'quotesProvider',
    'quantityDecimals',
    'popularRank',
    'rank',
    'status',
    'sourceHash',
    'seenAt',
    'createdAt',
    'updatedAt'
];

const OVERWRITTEN_COLUMNS: readonly string[] = [
    'symbol',
    'name',
    'kind',
    'typeGroup',
    'suggestedClassKey',
    'dollarExposure',
    'currency',
    'quotesProvider',
    'quantityDecimals',
    'maturityDate',
    'popularRank',
    'rank',
    'sourceHash'
];

type AssetColumn = Exclude<keyof Asset, 'maturityDate'>;

interface StoredLogo {
    readonly id: string;
    readonly logoUrl: string | null;
}

type AssetsQuery = SelectQueryBuilder<AssetsDatabase, 'Assets', Asset>;

type ConflictBuilder = ExpressionBuilder<OnConflictDatabase<AssetsDatabase, 'Assets'>, OnConflictTables<'Assets'>>;

function conflictUpdate(eb: ConflictBuilder, seenAt: Date): Record<string, unknown> {
    const hashChanged: Expression<SqlBool> = eb('Assets.sourceHash', 'is distinct from', eb.ref('excluded.sourceHash'));
    const reactivated: Expression<SqlBool> = eb('Assets.status', '<>', ASSET_STATUSES.active);
    return {
        ...Object.fromEntries(OVERWRITTEN_COLUMNS.map((column: string) => [column, eb.ref(`excluded.${column}` as 'excluded.symbol')])),
        status: ASSET_STATUSES.active,
        seenAt,
        updatedAt: eb
            .case()
            .when(eb.or([hashChanged, reactivated]))
            .then(new Date())
            .else(eb.ref('Assets.updatedAt'))
            .end()
    };
}

function chunksOf<T>(items: readonly T[], size: number): T[][] {
    return Array.from({ length: Math.ceil(items.length / size) }, (_unused: unknown, index: number) =>
        items.slice(index * size, (index + 1) * size)
    );
}

@Injectable()
export class AssetsRepository extends BareGlobalRepository<'Assets'> {
    public constructor(
        database: DatabaseClient,
        private readonly context: AppContext
    ) {
        super(database, 'Assets');
    }

    public async findAssetById(id: string): Promise<Asset | null> {
        const rows: Asset[] = await this.selectAssets().where('id', '=', id).limit(1).execute();
        return rows[0] ?? null;
    }

    public async findAssetsByIds(ids: readonly string[]): Promise<Asset[]> {
        if (ids.length === 0) {
            return [];
        }
        return this.selectAssets().where('id', 'in', ids).execute();
    }

    public async findAssetsByIdsAcrossCompanies(ids: readonly string[]): Promise<Asset[]> {
        if (ids.length === 0) {
            return [];
        }
        return this.selectColumns(this.selectSkipConstraint()).where('id', 'in', ids).execute();
    }

    public async findGlobalActiveByMarketAndSymbols(market: CatalogMarket, symbols: readonly string[]): Promise<Asset[]> {
        if (symbols.length === 0) {
            return [];
        }
        return this.selectColumns(this.selectScoped())
            .where('market', '=', market)
            .where('symbol', 'in', symbols)
            .where('status', '=', ASSET_STATUSES.active)
            .orderBy('rank', (order) => order.asc().nullsLast())
            .execute();
    }

    public async findOwnByMarketAndSymbols(market: CatalogMarket, symbols: readonly string[]): Promise<Asset[]> {
        if (symbols.length === 0) {
            return [];
        }
        return this.selectOwn().where('market', '=', market).where('symbol', 'in', symbols).execute();
    }

    public async listOwn(): Promise<Asset[]> {
        return this.selectOwn().orderBy('market', 'asc').orderBy('symbol', 'asc').execute();
    }

    public async eraseOwnReferences(): Promise<number> {
        const companyId: string = this.companyId;
        // eslint-disable-next-line local/repository-escape -- apagar a conta: as tabelas globais que apontam para Assets sem cascade só saem por aqui, filtradas pelos ativos da empresa
        const executor: Kysely<OwnAssetReferencesDatabase> = this.database.executor as unknown as Kysely<OwnAssetReferencesDatabase>;
        let erased: number = 0;
        for (const table of OWN_ASSET_REFERENCING_TABLES) {
            // eslint-disable-next-line no-restricted-syntax -- apagamento da conta (LGPD): só as linhas ligadas aos ativos que a própria empresa cadastrou
            const result: DeleteResult = await executor
                .deleteFrom(table)
                .where('assetId', 'in', executor.selectFrom('Assets').select('id').where('companyId', '=', companyId))
                .executeTakeFirst();
            erased += Number(result.numDeletedRows);
        }
        return erased;
    }

    public async createOwn(input: OwnAssetInput): Promise<Asset | null> {
        const companyId: string = this.companyId;
        const write: AssetWrite = ownAssetWriteOf(companyId, input);
        const rows: { id: string }[] = await this.insertBuilder()
            .values({ id: IdUtil.newId(), ...write, companyId, seenAt: new Date(), status: ASSET_STATUSES.active })
            .onConflict((conflict) => conflict.columns(['market', 'externalId']).doNothing())
            .returning('id')
            .execute();
        const created: string | undefined = rows[0]?.id;
        if (created === undefined) {
            return null;
        }
        return (await this.findAssetsByIdsAcrossCompanies([created]))[0] ?? null;
    }

    public async findAssetsByMarketAndExternalIds(market: CatalogMarket, externalIds: readonly string[]): Promise<Asset[]> {
        if (externalIds.length === 0) {
            return [];
        }
        return this.selectAssets().where('market', '=', market).where('externalId', 'in', externalIds).execute();
    }

    public async findActiveAssetsByMarketAndSymbols(market: CatalogMarket, symbols: readonly string[]): Promise<Asset[]> {
        if (symbols.length === 0) {
            return [];
        }
        return this.selectAssets()
            .where('market', '=', market)
            .where('symbol', 'in', symbols)
            .where('status', '=', ASSET_STATUSES.active)
            .orderBy('companyId', (order) => order.asc().nullsFirst())
            .orderBy('rank', (order) => order.asc().nullsLast())
            .execute();
    }

    public async findAssetByMarketAndExternalId(market: CatalogMarket, externalId: string): Promise<Asset | null> {
        const rows: Asset[] = await this.selectAssets()
            .where('market', '=', market)
            .where('externalId', '=', externalId)
            .limit(1)
            .execute();
        return rows[0] ?? null;
    }

    public async search(criteria: AssetSearchCriteria): Promise<Asset[]> {
        const base: AssetsQuery = this.selectAssets().where('status', '=', 'active');
        const grouped: AssetsQuery = criteria.group === undefined ? base : base.where('typeGroup', '=', criteria.group);
        if (criteria.text === '') {
            return grouped
                .where('popularRank', 'is not', null)
                .orderBy('popularRank', 'asc')
                .orderBy('symbol', 'asc')
                .limit(criteria.limit)
                .execute();
        }
        return this.textSearch(grouped, criteria).limit(criteria.limit).execute();
    }

    public async loadStates(market: CatalogMarket): Promise<StoredAssetState[]> {
        const rows: { externalId: string; sourceHash: string | null; status: string }[] = await this.selectScoped()
            .select(['externalId', 'sourceHash', 'status'])
            .where('market', '=', market)
            .execute();
        return rows.map((row): StoredAssetState => ({ ...row, status: row.status as AssetStatus }));
    }

    public async upsertAll(rows: readonly AssetWrite[], seenAt: Date): Promise<void> {
        for (const chunk of chunksOf(rows, UPSERT_CHUNK)) {
            await this.insertBuilder()
                .values(chunk.map((row: AssetWrite) => ({ id: IdUtil.newId(), ...row, seenAt, status: ASSET_STATUSES.active })))
                .onConflict((conflict) =>
                    conflict
                        .columns(['market', 'externalId'])
                        .doUpdateSet((eb: ConflictBuilder) => conflictUpdate(eb, seenAt))
                        .where('Assets.companyId', 'is', null)
                )
                .execute();
        }
    }

    public async recordLogos(logos: readonly AssetLogo[]): Promise<number> {
        const ids: string[] = logos.map((logo: AssetLogo): string => logo.assetId);
        const urls: string[] = logos.map((logo: AssetLogo): string => logo.logoUrl);
        const statement: RawBuilder<never> = this.rawSql<never>`
            UPDATE "Assets" SET "logoUrl" = "incoming"."logoUrl", "updatedAt" = now()
            FROM unnest(${ids}::uuid[], ${urls}::text[]) AS "incoming"("assetId", "logoUrl")
            WHERE "Assets"."id" = "incoming"."assetId" AND "Assets"."companyId" IS NULL
            AND "Assets"."logoUrl" IS DISTINCT FROM "incoming"."logoUrl"`;
        // eslint-disable-next-line local/repository-escape -- o logo é da linha global do catálogo (companyId IS NULL) e o lote casa id e logo por unnest, que o builder não monta
        const result: { numAffectedRows?: bigint } = await statement.execute(this.db);
        return Number(result.numAffectedRows ?? 0n);
    }

    public async findLogos(ids: readonly string[]): Promise<StoredLogo[]> {
        return this.selectSkipConstraint().select(['id', 'logoUrl']).where('id', 'in', ids).where('logoUrl', 'is not', null).execute();
    }

    public async delistUnseen(market: CatalogMarket, seenBefore: Date): Promise<number> {
        const rows: unknown[] = await this.updateManyRows(
            { market, status: ASSET_STATUSES.active, seenAt: { '<': seenBefore } },
            { status: ASSET_STATUSES.delisted, updatedAt: new Date() }
        );
        return rows.length;
    }

    public async countByStatus(market: CatalogMarket): Promise<StatusCount[]> {
        const rows: { status: string; total: string }[] = await this.selectScoped()
            .select(['status', this.rawSql<string>`count(*)`.as('total')])
            .where('market', '=', market)
            .groupBy('status')
            .execute();
        return rows.map((row): StatusCount => ({ status: row.status as AssetStatus, total: Number(row.total) }));
    }

    private textSearch(query: AssetsQuery, criteria: AssetSearchCriteria): AssetsQuery {
        const symbol: Expression<string> = this.rawSql<string>`lower("Assets"."symbol")`;
        const name: Expression<string> = this.rawSql<string>`lower("Assets"."name")`;
        const prefix: string = `${criteria.likeText}%`;
        const contains: string = `%${criteria.likeText}%`;
        return query
            .where((eb) =>
                eb.or([eb(symbol, 'like', prefix), eb(name, 'like', contains), this.rawSql<boolean>`${name} % ${criteria.text}`])
            )
            .orderBy(this.rawSql`case when ${symbol} = ${criteria.text} then 0 when ${symbol} like ${prefix} then 1 else 2 end`)
            .orderBy(this.rawSql`similarity(${name}, ${criteria.text}) desc`)
            .orderBy(this.rawSql`"Assets"."rank" asc nulls last`)
            .orderBy(this.rawSql`"Assets"."popularRank" asc nulls last`)
            .orderBy('symbol', 'asc');
    }

    protected override scopeFilter(): Record<string, unknown> {
        return { companyId: null };
    }

    private get companyId(): string {
        const companyId: string | undefined = this.context.getOrNull()?.companyId;
        if (companyId === undefined) {
            throw new MissingTenantContextError('Assets');
        }
        return companyId;
    }

    private selectOwn(): AssetsQuery {
        return this.selectColumns(this.selectSkipConstraint()).where('companyId', '=', this.companyId);
    }

    private selectVisible(): SelectQueryBuilder<AssetsDatabase, 'Assets', object> {
        const companyId: string | undefined = this.context.getOrNull()?.companyId;
        const base: SelectQueryBuilder<AssetsDatabase, 'Assets', object> = this.selectSkipConstraint();
        if (companyId === undefined) {
            return base.where('companyId', 'is', null);
        }
        return base.where((eb) => eb.or([eb('companyId', 'is', null), eb('companyId', '=', companyId)]));
    }

    private selectColumns(query: SelectQueryBuilder<AssetsDatabase, 'Assets', object>): AssetsQuery {
        return query.select([...ASSET_COLUMNS, this.maturityColumn().as('maturityDate')]);
    }

    private maturityColumn(): RawBuilder<string | null> {
        return this.rawSql<string | null>`to_char("Assets"."maturityDate", 'YYYY-MM-DD')`;
    }

    private selectAssets(): AssetsQuery {
        return this.selectColumns(this.selectVisible());
    }
}
