import { Injectable } from '@nestjs/common';
// eslint-disable-next-line local/repository-escape -- tabela global sem empresa; sql.ref e sql.join montam o NOT EXISTS do reenvio e o descarte do resumo, que o builder tipado só da tabela não alcança
import { RawBuilder, sql } from 'kysely';
import { DatabaseClient } from '../../../core/database/database.client';
import { BareGlobalRepository } from '../../../core/database/repositories/bare-global.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { DocumentFeedRowQuery } from '../domain/market-document-feed.types';
import {
    DOCUMENT_STATUSES,
    FEED_STATUSES,
    MarketDocumentInsert,
    MarketDocumentRow,
    MarketDocumentWrite,
    SKIP_REASONS
} from '../domain/market-documents.types';

const UPSERT_CHUNK: number = 200;
const OUTER: string = 'MarketDocuments';
const NEWER: string = 'newer';

function chunksOf<T>(items: readonly T[], size: number): T[][] {
    return Array.from({ length: Math.ceil(items.length / size) }, (_unused: unknown, index: number) =>
        items.slice(index * size, (index + 1) * size)
    );
}

type TransitionPatch = Partial<Pick<MarketDocumentRow, 'status' | 'skipReason' | 'extractedText' | 'textHash' | 'attempts'>>;

function rowOf(document: MarketDocumentWrite): MarketDocumentInsert {
    return {
        id: IdUtil.newId(),
        source: document.source,
        externalId: document.externalId,
        issuerCnpj: document.issuerCnpj,
        assetIds: [...document.assetIds],
        category: document.category,
        title: document.title,
        publishedAt: new Date(document.publishedAt),
        url: document.url,
        status: document.status,
        skipReason: document.skipReason
    };
}

@Injectable()
export class MarketDocumentsRepository extends BareGlobalRepository<'MarketDocuments'> {
    public constructor(database: DatabaseClient) {
        super(database, 'MarketDocuments');
    }

    public async upsertMany(documents: readonly MarketDocumentWrite[]): Promise<void> {
        for (const chunk of chunksOf(documents, UPSERT_CHUNK)) {
            await this.upsertChunk(chunk);
        }
    }

    private async upsertChunk(chunk: readonly MarketDocumentWrite[]): Promise<void> {
        await this.insertBuilder()
            .values(chunk.map(rowOf))
            .onConflict((conflict) =>
                conflict
                    .columns(['source', 'externalId'])
                    .doUpdateSet({ assetIds: this.unionOfAssetIds(), updatedAt: new Date() })
                    .where(this.hasNewAssetIds())
            )
            .execute();
    }

    private unionOfAssetIds(): RawBuilder<string[]> {
        return this.rawSql<string[]>`ARRAY(SELECT DISTINCT unnest("MarketDocuments"."assetIds" || excluded."assetIds") ORDER BY 1)`;
    }

    private hasNewAssetIds(): RawBuilder<boolean> {
        return this.rawSql<boolean>`NOT ("MarketDocuments"."assetIds" @> excluded."assetIds")`;
    }

    public async findPending(limit: number): Promise<MarketDocumentRow[]> {
        return this.selectScoped()
            .selectAll()
            .where('status', '=', DOCUMENT_STATUSES.pending)
            .orderBy('publishedAt', 'desc')
            .limit(limit)
            .execute();
    }

    public async findExtracted(limit: number): Promise<MarketDocumentRow[]> {
        return this.selectScoped()
            .selectAll()
            .where('status', '=', DOCUMENT_STATUSES.extracted)
            .orderBy('publishedAt', 'desc')
            .limit(limit)
            .execute();
    }

    public async findFeed(assetIds: readonly string[], since: Date, limit: number): Promise<MarketDocumentRow[]> {
        return this.selectScoped()
            .selectAll()
            .where('publishedAt', '>=', since)
            .where('status', 'in', [...FEED_STATUSES])
            .where(this.rawSql<boolean>`NOT ("status" = ${DOCUMENT_STATUSES.skipped} AND "skipReason" = ${SKIP_REASONS.routineCategory})`)
            .where(this.rawSql<boolean>`"assetIds" && ${[...assetIds]}::uuid[]`)
            .orderBy('publishedAt', 'desc')
            .limit(limit)
            .execute();
    }

    public async findFeedPage(query: DocumentFeedRowQuery): Promise<MarketDocumentRow[]> {
        return this.selectScoped()
            .selectAll()
            .where(this.isVisible(OUTER, query))
            .where(this.rawSql<boolean>`NOT ${this.hasNewerResend(query)}`)
            .$if(query.search !== null, (builder) => builder.where(this.matchesSearch(query)))
            .$if(query.before !== null, (builder) =>
                builder.where((eb) =>
                    eb(eb.refTuple('publishedAt', 'id'), '<', eb.tuple(query.before?.publishedAt ?? new Date(0), query.before?.id ?? ''))
                )
            )
            .orderBy('publishedAt', 'desc')
            .orderBy('id', 'desc')
            .limit(query.limit)
            .execute();
    }

    private isVisible(alias: string, query: DocumentFeedRowQuery): RawBuilder<boolean> {
        const column = (name: string): RawBuilder<unknown> => sql.ref(`${alias}.${name}`);
        const statuses: RawBuilder<unknown> = sql.join(FEED_STATUSES.map((status: string): RawBuilder<string> => sql<string>`${status}`));
        return this.rawSql<boolean>`(${column('status')} IN (${statuses})
            AND NOT (${column('status')} = ${DOCUMENT_STATUSES.skipped} AND ${column('skipReason')} IS NOT DISTINCT FROM ${SKIP_REASONS.routineCategory})
            AND ${column('assetIds')} && ${[...query.assetIds]}::uuid[]
            AND NOT ${this.isDiscarded(alias, query)})`;
    }

    private isDiscarded(alias: string, query: DocumentFeedRowQuery): RawBuilder<boolean> {
        const [primary, ...fallbacks] = query.locales;
        const documentId: RawBuilder<unknown> = sql.ref(`${alias}.id`);
        const fallback: RawBuilder<boolean> =
            fallbacks.length === 0
                ? this.rawSql<boolean>`false`
                : this.rawSql<boolean>`("discarded"."locale" IN (${sql.join(fallbacks)}) AND NOT EXISTS (
                    SELECT 1 FROM "MarketDocumentSummaries" AS "own" WHERE "own"."documentId" = ${documentId} AND "own"."locale" = ${primary}))`;
        return this.rawSql<boolean>`EXISTS (
            SELECT 1 FROM "MarketDocumentSummaries" AS "discarded"
            WHERE "discarded"."documentId" = ${documentId} AND "discarded"."discard"
            AND ("discarded"."locale" = ${primary} OR ${fallback}))`;
    }

    private hasNewerResend(query: DocumentFeedRowQuery): RawBuilder<boolean> {
        const outer = (name: string): RawBuilder<unknown> => sql.ref(`${OUTER}.${name}`);
        const newer = (name: string): RawBuilder<unknown> => sql.ref(`${NEWER}.${name}`);
        return this.rawSql<boolean>`EXISTS (
            SELECT 1 FROM "MarketDocuments" AS "newer"
            WHERE ${newer('issuerCnpj')} = ${outer('issuerCnpj')}
            AND ${newer('source')} = ${outer('source')}
            AND ${newer('category')} = ${outer('category')}
            AND (${newer('publishedAt')} AT TIME ZONE 'UTC')::date = (${outer('publishedAt')} AT TIME ZONE 'UTC')::date
            AND (${newer('publishedAt')}, ${newer('id')}) > (${outer('publishedAt')}, ${outer('id')})
            AND ${this.isVisible(NEWER, query)})`;
    }

    private matchesSearch(query: DocumentFeedRowQuery): RawBuilder<boolean> {
        const pattern: string = query.search?.pattern ?? '';
        const assetIds: string[] = [...(query.search?.assetIds ?? [])];
        return this.rawSql<boolean>`(unaccent("MarketDocuments"."title") ILIKE unaccent(${pattern})
            OR "MarketDocuments"."assetIds" && ${assetIds}::uuid[]
            OR EXISTS (
                SELECT 1 FROM "MarketDocumentSummaries" AS "matched"
                WHERE "matched"."documentId" = "MarketDocuments"."id"
                AND "matched"."locale" IN (${sql.join([...query.locales])})
                AND unaccent("matched"."summary") ILIKE unaccent(${pattern})))`;
    }

    public async transitionPending(id: string, patch: TransitionPatch): Promise<boolean> {
        const rows: MarketDocumentRow[] = await this.updateManyRows({ id, status: DOCUMENT_STATUSES.pending }, patch);
        return rows.length > 0;
    }

    public async transitionExtracted(id: string, patch: TransitionPatch): Promise<boolean> {
        const rows: MarketDocumentRow[] = await this.updateManyRows({ id, status: DOCUMENT_STATUSES.extracted }, patch);
        return rows.length > 0;
    }
}
