import { profileOf } from '../domain/asset-profiles';
import { Asset } from '../domain/catalog.types';
import { AssetItem } from '../validation/catalog.schemas';

export function toAssetItem(asset: Asset): AssetItem {
    const profile: ReturnType<typeof profileOf> = profileOf(asset.market, asset.symbol);
    return {
        id: asset.id,
        symbol: asset.symbol,
        name: asset.name,
        market: asset.market as AssetItem['market'],
        kind: asset.kind as AssetItem['kind'],
        typeGroup: asset.typeGroup as AssetItem['typeGroup'],
        currency: asset.currency as AssetItem['currency'],
        suggestedClassKey: asset.suggestedClassKey,
        dollarExposure: asset.dollarExposure,
        quantityDecimals: asset.quantityDecimals,
        maturityDate: asset.maturityDate,
        sector: profile.sector,
        issuerGroupId: profile.issuerGroupId,
        ownedByCompany: asset.companyId !== null
    };
}
