import {
    AssetWrite,
    CLASS_KEYS,
    ClassKey,
    MARKET_ATTRIBUTES,
    MARKETS,
    OwnAssetInput,
    OwnAssetKind,
    OwnAssetMarket,
    TYPE_GROUPS,
    TypeGroup
} from './catalog.types';

interface OwnAssetProfile {
    readonly typeGroup: TypeGroup;
    readonly suggestedClassKey: ClassKey | null;
    readonly dollarExposure: boolean;
}

const PROFILE_BY_KIND: Readonly<Record<OwnAssetKind, OwnAssetProfile>> = {
    stock: { typeGroup: TYPE_GROUPS.acoesEua, suggestedClassKey: CLASS_KEYS.acoesEua, dollarExposure: true },
    etf: { typeGroup: TYPE_GROUPS.acoesEua, suggestedClassKey: null, dollarExposure: true },
    reit: { typeGroup: TYPE_GROUPS.reits, suggestedClassKey: CLASS_KEYS.reits, dollarExposure: true },
    crypto: { typeGroup: TYPE_GROUPS.cripto, suggestedClassKey: CLASS_KEYS.cripto, dollarExposure: false }
};

const MARKET_BY_KIND: Readonly<Record<OwnAssetKind, OwnAssetMarket>> = {
    stock: MARKETS.us,
    etf: MARKETS.us,
    reit: MARKETS.us,
    crypto: MARKETS.crypto
};

export function kindFitsMarket(market: OwnAssetMarket, kind: OwnAssetKind): boolean {
    return MARKET_BY_KIND[kind] === market;
}

export function ownExternalIdOf(companyId: string, symbol: string): string {
    return `${companyId}:${symbol}`;
}

export function ownAssetWriteOf(companyId: string, input: OwnAssetInput): AssetWrite {
    const profile: OwnAssetProfile = PROFILE_BY_KIND[input.kind];
    return {
        market: input.market,
        externalId: ownExternalIdOf(companyId, input.symbol),
        symbol: input.symbol,
        name: input.name,
        kind: input.kind,
        typeGroup: profile.typeGroup,
        suggestedClassKey: profile.suggestedClassKey,
        dollarExposure: profile.dollarExposure,
        currency: 'USD',
        quotesProvider: MARKET_ATTRIBUTES[input.market].quotesProvider,
        quantityDecimals: MARKET_ATTRIBUTES[input.market].quantityDecimals,
        maturityDate: null,
        popularRank: null,
        rank: null,
        sourceHash: null
    };
}
