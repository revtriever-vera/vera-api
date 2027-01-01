import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { decimalStringOf } from '../../../shared/utils/decimal.util';
import { MANUAL_PRICE_LIMIT, ManualPrice, ManualPriceWrite } from '../domain/manual-prices.types';

interface ManualPriceSelection {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly enteredPrice: string | null;
    readonly enteredCurrency: string | null;
    readonly exchangeRate: string | null;
    readonly exchangeRateDate: string | null;
    readonly updatedAt: Date;
}

function manualPriceOf(row: ManualPriceSelection): ManualPrice {
    return {
        ...row,
        price: decimalStringOf(row.price),
        enteredPrice: row.enteredPrice === null ? null : decimalStringOf(row.enteredPrice),
        exchangeRate: row.exchangeRate === null ? null : decimalStringOf(row.exchangeRate)
    };
}

@Injectable()
export class ManualPricesRepository extends TenantRepository<'ManualPrices'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'ManualPrices');
    }

    public async replaceForAsset(write: ManualPriceWrite): Promise<ManualPrice> {
        const now: Date = new Date();
        const { assetId, ...values }: ManualPriceWrite = write;
        await this.insertBuilder()
            .values({ id: IdUtil.newId(), companyId: this.companyId, assetId, ...values, updatedAt: now })
            .onConflict((conflict) =>
                conflict
                    .columns(['companyId', 'assetId'])
                    .where('deletedAt', 'is', null)
                    .doUpdateSet({ ...values, updatedAt: now })
            )
            .execute();
        const [saved]: ManualPrice[] = await this.findByAssetIds([assetId]);
        if (saved === undefined) {
            throw new Error('manual price not found after write');
        }
        return saved;
    }

    public async findByAssetIds(assetIds: readonly string[]): Promise<ManualPrice[]> {
        if (assetIds.length === 0) {
            return [];
        }
        return this.rowsOf(assetIds);
    }

    public async listAll(): Promise<ManualPrice[]> {
        return this.rowsOf(null);
    }

    public async softDeleteForAsset(assetId: string): Promise<number> {
        return (await this.updateManyRows({ assetId }, { deletedAt: new Date() })).length;
    }

    public async hasAny(): Promise<boolean> {
        const row: { id: string } | undefined = await this.selectScoped().select('id').limit(1).executeTakeFirst();
        return row !== undefined;
    }

    private async rowsOf(assetIds: readonly string[] | null): Promise<ManualPrice[]> {
        const rows: ManualPriceSelection[] = await this.selectScoped()
            .select([
                'assetId',
                'price',
                'currency',
                'enteredPrice',
                'enteredCurrency',
                'exchangeRate',
                'updatedAt',
                this.rawSql<string>`to_char("priceDate", 'YYYY-MM-DD')`.as('priceDate'),
                this.rawSql<string | null>`to_char("exchangeRateDate", 'YYYY-MM-DD')`.as('exchangeRateDate')
            ])
            .$if(assetIds !== null, (query) => query.where('assetId', 'in', assetIds ?? []))
            .orderBy('updatedAt', 'desc')
            .limit(MANUAL_PRICE_LIMIT)
            .execute();
        return rows.map(manualPriceOf);
    }
}
