import { Injectable } from '@nestjs/common';
import { AssetDomain } from '../domain/asset.domain';
import { AssetNotFoundError, OwnAssetInCatalogError } from '../domain/catalog.errors';
import { Asset, OwnAssetInput } from '../domain/catalog.types';
import { toAssetItem } from '../services/asset-item.mapper';
import { CatalogLogService } from '../services/catalog-log.service';
import { AssetItem } from '../validation/catalog.schemas';

export interface OwnAssetRegistration {
    readonly asset: AssetItem;
    readonly created: boolean;
}

@Injectable()
export class OwnAssetApplication {
    public constructor(
        private readonly assets: AssetDomain,
        private readonly logs: CatalogLogService
    ) {}

    public async register(input: OwnAssetInput): Promise<OwnAssetRegistration> {
        const inCatalog: Asset | null = await this.assets.findGlobalActiveByMarketAndSymbol(input.market, input.symbol);
        if (inCatalog !== null) {
            this.logs.ownAssetRegistered('in_catalog', inCatalog.id, input.market, input.kind);
            throw new OwnAssetInCatalogError(inCatalog.id);
        }
        const created: Asset | null = await this.assets.createOwn(input);
        if (created !== null) {
            this.logs.ownAssetRegistered('created', created.id, input.market, input.kind);
            return { asset: toAssetItem(created), created: true };
        }
        const existing: Asset = await this.existingOwn(input);
        this.logs.ownAssetRegistered('existing', existing.id, input.market, input.kind);
        return { asset: toAssetItem(existing), created: false };
    }

    private async existingOwn(input: OwnAssetInput): Promise<Asset> {
        const found: Asset[] = await this.assets.findOwnByMarketAndSymbols(input.market, [input.symbol]);
        const existing: Asset | undefined = found[0];
        if (existing === undefined) {
            throw new AssetNotFoundError(input.symbol);
        }
        return existing;
    }
}
