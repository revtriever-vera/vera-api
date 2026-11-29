import cryptoCuratedAssetsJson from '../data/crypto-curated-assets.json';
import usCuratedAssetsJson from '../data/us-curated-assets.json';
import { CATALOG_SOURCES, CatalogSource } from '../domain/catalog.types';
import { AssetSourcePort, SourceAsset } from '../ports/asset-source.port';
import { cryptoCuratedAssetsSchema, SeedAsset, usCuratedAssetsSchema } from '../validation/curated-maps.schemas';

export type CuratedSource = typeof CATALOG_SOURCES.us | typeof CATALOG_SOURCES.crypto;

export const CURATED_ASSETS: Readonly<Record<CuratedSource, readonly SeedAsset[]>> = {
    us: usCuratedAssetsSchema.parse(usCuratedAssetsJson),
    crypto: cryptoCuratedAssetsSchema.parse(cryptoCuratedAssetsJson)
};

export function isCuratedSource(source: CatalogSource): source is CuratedSource {
    return source === CATALOG_SOURCES.us || source === CATALOG_SOURCES.crypto;
}

export class CuratedAssetSourceDriver extends AssetSourcePort {
    public override readonly delistsUnseen: boolean = false;

    public constructor(public readonly source: CuratedSource) {
        super();
    }

    public fetchAll(): Promise<readonly SourceAsset[]> {
        return Promise.resolve(
            CURATED_ASSETS[this.source].map((asset: SeedAsset): SourceAsset => ({
                externalId: asset.externalId,
                symbol: asset.symbol,
                name: asset.name,
                kind: asset.kind,
                currency: asset.currency,
                rank: asset.rank,
                raw: { curated: 'true' }
            }))
        );
    }
}
