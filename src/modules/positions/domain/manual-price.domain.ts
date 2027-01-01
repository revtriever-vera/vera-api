import { Injectable } from '@nestjs/common';
import { ManualPricesRepository } from '../repositories/manual-prices.repository';
import { ManualPrice, ManualPriceWrite } from './manual-prices.types';

@Injectable()
export class ManualPriceDomain {
    public constructor(private readonly prices: ManualPricesRepository) {}

    public async save(write: ManualPriceWrite): Promise<ManualPrice> {
        return this.prices.replaceForAsset(write);
    }

    public async remove(assetId: string): Promise<boolean> {
        return (await this.prices.softDeleteForAsset(assetId)) > 0;
    }

    public async findByAssetIds(assetIds: readonly string[]): Promise<ManualPrice[]> {
        return this.prices.findByAssetIds(assetIds);
    }

    public async listAll(): Promise<ManualPrice[]> {
        return this.prices.listAll();
    }

    public async hasAny(): Promise<boolean> {
        return this.prices.hasAny();
    }
}
