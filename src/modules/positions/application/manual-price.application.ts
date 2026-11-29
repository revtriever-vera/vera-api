import { Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { ManualPriceDomain } from '../domain/manual-price.domain';
import { toManualPriceView } from '../domain/manual-price.mapper';
import { ManualPrice, ManualPriceView, SaveManualPriceInput } from '../domain/manual-prices.types';
import { ManualPricesLogService } from '../services/manual-prices-log.service';
import { ManualPriceWriterService } from '../services/manual-price-writer.service';

@Injectable()
export class ManualPriceApplication {
    public constructor(
        private readonly writer: ManualPriceWriterService,
        private readonly prices: ManualPriceDomain,
        private readonly catalog: AssetCatalogService,
        private readonly logs: ManualPricesLogService
    ) {}

    public async save(assetId: string, input: SaveManualPriceInput): Promise<ManualPriceView> {
        return this.writer.save(assetId, input);
    }

    public async remove(assetId: string): Promise<void> {
        this.logs.removed(await this.prices.remove(assetId));
    }

    public async list(): Promise<readonly ManualPriceView[]> {
        const stored: ManualPrice[] = await this.prices.listAll();
        const assets: Asset[] = await this.catalog.findManyByIds(stored.map((price: ManualPrice): string => price.assetId));
        const marketById: ReadonlyMap<string, string> = new Map(assets.map((asset: Asset): [string, string] => [asset.id, asset.market]));
        const today: string = DateUtil.todayInBrazil();
        return stored.map((price: ManualPrice): ManualPriceView => toManualPriceView(price, marketById.get(price.assetId) ?? '', today));
    }
}
