import { Injectable } from '@nestjs/common';
import { AliasedRawBuilder, Insertable } from 'kysely';
import { DatabaseClient } from '../../../core/database/database.client';
import { BareGlobalRepository } from '../../../core/database/repositories/bare-global.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { AssetPeriodCloseRow, PeriodCloseWrite, StoredPeriodClose } from '../domain/market-data.types';

const INSERT_BATCH: number = 500;
const READ_LIMIT: number = 5000;
const DELETE_BATCH: number = 1000;

function insertableOf(row: PeriodCloseWrite, at: Date): Insertable<AssetPeriodCloseRow> {
    return {
        id: IdUtil.newId(),
        assetId: row.assetId,
        periodKind: row.periodKind,
        periodEnd: row.periodEnd,
        price: row.price,
        adjustedPrice: row.adjustedPrice,
        currency: row.currency,
        priceDate: row.priceDate,
        source: row.source,
        missedAt: row.missed ? at : null,
        fetchedAt: at
    };
}

@Injectable()
export class AssetPeriodClosesRepository extends BareGlobalRepository<'AssetPeriodCloses'> {
    public constructor(database: DatabaseClient) {
        super(database, 'AssetPeriodCloses');
    }

    public async listFor(assetIds: readonly string[], periodKind: string, periodEnds: readonly string[]): Promise<StoredPeriodClose[]> {
        if (assetIds.length === 0 || periodEnds.length === 0) {
            return [];
        }
        return this.selectScoped()
            .select(['assetId', 'currency', 'source'])
            .select(this.textColumns())
            .where('assetId', 'in', [...assetIds])
            .where('periodKind', '=', periodKind)
            .where(
                'periodEnd',
                'in',
                periodEnds.map((periodEnd: string) => this.rawSql<Date>`${periodEnd}::date`)
            )
            .orderBy('periodEnd', 'asc')
            .limit(READ_LIMIT)
            .execute();
    }

    public async insertMissing(rows: readonly PeriodCloseWrite[], at: Date): Promise<number> {
        let inserted: number = 0;
        for (let offset: number = 0; offset < rows.length; offset += INSERT_BATCH) {
            inserted += await this.insertBatch(rows.slice(offset, offset + INSERT_BATCH), at);
        }
        return inserted;
    }

    public async pruneBefore(cutoff: Date): Promise<number> {
        let deleted: number = 0;
        let removed: number = await this.hardDeleteBefore('periodEnd', cutoff, DELETE_BATCH);
        while (removed > 0) {
            deleted += removed;
            removed = removed < DELETE_BATCH ? 0 : await this.hardDeleteBefore('periodEnd', cutoff, DELETE_BATCH);
        }
        return deleted;
    }

    private textColumns(): [
        AliasedRawBuilder<string, 'periodEnd'>,
        AliasedRawBuilder<string | null, 'price'>,
        AliasedRawBuilder<string | null, 'adjustedPrice'>,
        AliasedRawBuilder<string | null, 'priceDate'>,
        AliasedRawBuilder<boolean, 'missed'>
    ] {
        return [
            this.rawSql<string>`to_char("periodEnd", 'YYYY-MM-DD')`.as('periodEnd'),
            this.rawSql<string | null>`"price"::text`.as('price'),
            this.rawSql<string | null>`"adjustedPrice"::text`.as('adjustedPrice'),
            this.rawSql<string | null>`to_char("priceDate", 'YYYY-MM-DD')`.as('priceDate'),
            this.rawSql<boolean>`"missedAt" IS NOT NULL`.as('missed')
        ];
    }

    private async insertBatch(batch: readonly PeriodCloseWrite[], at: Date): Promise<number> {
        if (batch.length === 0) {
            return 0;
        }
        const inserted: { id: string }[] = await this.insertBuilder()
            .values(batch.map((row: PeriodCloseWrite): Insertable<AssetPeriodCloseRow> => insertableOf(row, at)))
            .onConflict((conflict) => conflict.columns(['assetId', 'periodKind', 'periodEnd']).doNothing())
            .returning('id')
            .execute();
        return inserted.length;
    }
}
