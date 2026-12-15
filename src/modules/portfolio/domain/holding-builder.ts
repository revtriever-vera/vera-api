import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { nativeValueOf, valueNative, ValuedAmount } from './holding-valuation';
import {
    FIXED_INCOME_TYPE_GROUP,
    HOLDING_KINDS,
    Holding,
    SourceDeclaration,
    SourceAsset,
    SourceManualPrice,
    SourcePosition,
    SourceQuote,
    SourceRate,
    SourceTitle,
    USD_CURRENCY,
    VALUE_SOURCE_BY_MARKET,
    VALUE_SOURCE_BY_PROVIDER,
    VALUE_SOURCES,
    ValueSource
} from './portfolio.types';

export type BareHolding = Omit<Holding, 'classId' | 'storedTargetInClassBps' | 'effectiveTargetInClassBps'>;

export interface ValuationContext {
    readonly baseCurrency: string;
    readonly usdRate: SourceRate | null;
}

type PricingFields = Pick<BareHolding, 'unitPrice' | 'priceCurrency' | 'priceDate' | 'valueSource'>;
type QuantityFlags = Pick<BareHolding, 'isZeroQuantity' | 'missingQuote' | 'stale' | 'isSample'>;
type AmountFields = Pick<BareHolding, 'nativeValueMinor' | 'nativeCurrency' | 'valueMinor' | 'missingRate'>;

export interface ChosenPrice {
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly valueSource: ValueSource;
    readonly stale: boolean;
}

function quotePriceOf(asset: SourceAsset, quote: SourceQuote): ChosenPrice {
    const byMarket: ValueSource = VALUE_SOURCE_BY_MARKET[asset.market] ?? VALUE_SOURCES.brapi;
    return {
        price: quote.price,
        currency: quote.currency,
        priceDate: quote.priceDate,
        valueSource: VALUE_SOURCE_BY_PROVIDER[quote.source] ?? byMarket,
        stale: quote.stale
    };
}

function manualPriceOf(manual: SourceManualPrice): ChosenPrice {
    return {
        price: manual.price,
        currency: manual.currency,
        priceDate: manual.priceDate,
        valueSource: VALUE_SOURCES.manual,
        stale: manual.stale
    };
}

function quoteWins(quote: SourceQuote, manual: SourceManualPrice | null): boolean {
    return !quote.stale || manual === null || manual.priceDate <= quote.priceDate;
}

export function chosenPriceOf(asset: SourceAsset, quote: SourceQuote | null, manual: SourceManualPrice | null): ChosenPrice | null {
    if (quote !== null && quoteWins(quote, manual)) {
        return quotePriceOf(asset, quote);
    }
    return manual === null ? null : manualPriceOf(manual);
}

function pricingOf(asset: SourceAsset, chosen: ChosenPrice | null): PricingFields {
    return {
        unitPrice: chosen?.price ?? null,
        priceCurrency: chosen?.currency ?? null,
        priceDate: chosen?.priceDate ?? null,
        valueSource: chosen?.valueSource ?? VALUE_SOURCE_BY_MARKET[asset.market] ?? VALUE_SOURCES.brapi
    };
}

function flagsOf(position: SourcePosition, chosen: ChosenPrice | null): QuantityFlags {
    const isZeroQuantity: boolean = DecimalUtil.of(position.quantity).isZero();
    return {
        isSample: position.isSample,
        isZeroQuantity,
        missingQuote: chosen === null && !isZeroQuantity,
        stale: chosen?.stale === true && !isZeroQuantity
    };
}

function amountsOf(valued: ValuedAmount, currency: string): AmountFields {
    return {
        nativeValueMinor: valued.nativeValueMinor,
        nativeCurrency: currency,
        valueMinor: valued.valueMinor,
        missingRate: valued.missingRate
    };
}

type IdentityFields = Pick<
    BareHolding,
    | 'kind'
    | 'id'
    | 'assetId'
    | 'symbol'
    | 'name'
    | 'market'
    | 'typeGroup'
    | 'quantity'
    | 'quantityDecimals'
    | 'dollarExposure'
    | 'assetKind'
    | 'sector'
    | 'issuerGroupId'
>;

function identityOf(position: SourcePosition, asset: SourceAsset): IdentityFields {
    return {
        kind: HOLDING_KINDS.position,
        id: position.id,
        assetId: asset.id,
        symbol: asset.symbol,
        name: asset.name,
        market: asset.market,
        typeGroup: asset.typeGroup,
        quantity: position.quantity,
        quantityDecimals: asset.quantityDecimals,
        dollarExposure: asset.dollarExposure || asset.currency === USD_CURRENCY,
        assetKind: asset.assetKind,
        sector: asset.sector,
        issuerGroupId: asset.issuerGroupId
    };
}

const DAILY_LIQUIDITY: string = 'daily';
const TREASURY_ASSET_KIND: string = 'treasury';
const DAILY_TREASURY_PREFIX: string = 'tesouro selic';

export function isDailyLiquidityTreasury(asset: Pick<SourceAsset, 'assetKind' | 'symbol'>): boolean {
    return (
        asset.assetKind === TREASURY_ASSET_KIND && asset.symbol.trim().toLowerCase().replace(/\s+/g, ' ').startsWith(DAILY_TREASURY_PREFIX)
    );
}

export function positionHolding(
    position: SourcePosition,
    asset: SourceAsset,
    chosen: ChosenPrice | null,
    context: ValuationContext
): BareHolding {
    const native: number = chosen === null ? 0 : nativeValueOf(position.quantity, chosen.price, asset.currency);
    const valued: ValuedAmount = valueNative(native, asset.currency, context.baseCurrency, context.usdRate);
    return {
        ...identityOf(position, asset),
        issuerId: null,
        titleKind: null,
        dailyLiquidity: isDailyLiquidityTreasury(asset),
        estimated: false,
        matured: false,
        indexDataMissing: false,
        holderUserId: position.holderUserId,
        ...pricingOf(asset, chosen),
        ...flagsOf(position, chosen),
        ...amountsOf(valued, asset.currency)
    };
}

function titleFlagsOf(title: SourceTitle): Pick<BareHolding, 'estimated' | 'matured' | 'indexDataMissing' | 'dollarExposure' | 'isSample'> {
    return {
        isSample: title.isSample,
        estimated: title.estimated,
        matured: title.matured,
        indexDataMissing: title.indexDataMissing,
        dollarExposure: title.currency === USD_CURRENCY
    };
}

const NO_QUOTE_FIELDS: Pick<
    BareHolding,
    'assetId' | 'market' | 'quantity' | 'quantityDecimals' | 'unitPrice' | 'priceCurrency' | 'missingQuote' | 'stale' | 'isZeroQuantity'
> = {
    assetId: null,
    market: null,
    quantity: null,
    quantityDecimals: null,
    unitPrice: null,
    priceCurrency: null,
    missingQuote: false,
    stale: false,
    isZeroQuantity: false
};

export function titleHolding(title: SourceTitle, context: ValuationContext): BareHolding {
    const valued: ValuedAmount = valueNative(title.valueMinor, title.currency, context.baseCurrency, context.usdRate);
    return {
        kind: HOLDING_KINDS.fixedIncome,
        id: title.id,
        symbol: title.name,
        name: title.name,
        typeGroup: FIXED_INCOME_TYPE_GROUP,
        assetKind: null,
        sector: null,
        issuerGroupId: title.issuerGroupId,
        issuerId: title.issuerId,
        titleKind: title.titleKind,
        dailyLiquidity: title.liquidity === DAILY_LIQUIDITY,
        holderUserId: title.holderUserId,
        valueSource: VALUE_SOURCE_BY_PROVIDER[title.source] ?? VALUE_SOURCES.curveCdi,
        priceDate: title.asOf,
        ...NO_QUOTE_FIELDS,
        ...titleFlagsOf(title),
        ...amountsOf(valued, title.currency)
    };
}

const DECLARED_FIELDS: Pick<
    BareHolding,
    | 'assetKind'
    | 'sector'
    | 'issuerGroupId'
    | 'issuerId'
    | 'titleKind'
    | 'dailyLiquidity'
    | 'holderUserId'
    | 'valueSource'
    | 'isSample'
    | 'estimated'
    | 'matured'
    | 'indexDataMissing'
> = {
    assetKind: null,
    sector: null,
    issuerGroupId: null,
    issuerId: null,
    titleKind: null,
    dailyLiquidity: false,
    holderUserId: null,
    valueSource: VALUE_SOURCES.manual,
    isSample: false,
    estimated: false,
    matured: false,
    indexDataMissing: false
};

function declaredProfile(
    row: SourceDeclaration,
    assets: ReadonlyMap<string, SourceAsset>
): Pick<BareHolding, 'market' | 'assetKind' | 'sector' | 'issuerGroupId' | 'dollarExposure'> {
    const asset: SourceAsset | undefined = row.assetId === null ? undefined : assets.get(row.assetId);
    if (asset === undefined) {
        return { market: null, assetKind: null, sector: null, issuerGroupId: null, dollarExposure: row.currency === USD_CURRENCY };
    }
    const { market, assetKind, sector, issuerGroupId, dollarExposure }: SourceAsset = asset;
    return { market, assetKind, sector, issuerGroupId, dollarExposure };
}

export function declaredHolding(row: SourceDeclaration, assets: ReadonlyMap<string, SourceAsset>, context: ValuationContext): BareHolding {
    const fixed: boolean = row.typeGroup === FIXED_INCOME_TYPE_GROUP;
    const valued: ValuedAmount = valueNative(row.amountCents, row.currency, context.baseCurrency, context.usdRate);
    return {
        ...NO_QUOTE_FIELDS,
        kind: fixed ? HOLDING_KINDS.fixedIncome : HOLDING_KINDS.position,
        id: row.id,
        symbol: row.product,
        name: row.institution === null ? row.product : [row.product, row.institution].join(' · '),
        typeGroup: row.typeGroup,
        assetId: row.assetId,
        ...DECLARED_FIELDS,
        ...declaredProfile(row, assets),
        priceDate: row.asOf,
        ...amountsOf(valued, row.currency)
    };
}

export function isDeclared(holding: Holding): boolean {
    return holding.valueSource === VALUE_SOURCES.manual && holding.quantity === null;
}
