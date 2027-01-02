import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { Conversion, convertMinor } from './currency-conversion';
import { ChosenPrice, chosenPriceOf } from './holding-builder';
import { resolveHoldingGroup } from './holding-group';
import { positionSnapshotOf, titleSnapshotOf } from './holding-snapshot';
import {
    BRL_CURRENCY,
    BrlHoldingsSource,
    BrlSourceAsset,
    BrlSourceAssignment,
    BrlSourceManualPrice,
    BrlSourcePosition,
    BrlSourceQuote,
    BrlSourceTitle,
    GroupedHolding,
    HoldingClassRef,
    InvestmentGroup
} from './holding-groups.types';
import { FIXED_INCOME_TYPE_GROUP, HOLDING_KINDS, PortfolioRate, SourceAsset, VALUE_SOURCES } from './portfolio.types';
import { nativeValueOf } from './holding-valuation';

interface ClassLookup {
    readonly classesById: ReadonlyMap<string, HoldingClassRef>;
    readonly classIdByHolding: ReadonlyMap<string, string>;
}

interface ResolvedPlacement {
    readonly classId: string | null;
    readonly group: InvestmentGroup;
}

type PositionIdentity = Pick<
    GroupedHolding,
    'kind' | 'id' | 'group' | 'name' | 'symbol' | 'bank' | 'product' | 'assetId' | 'classId' | 'market' | 'quantity'
>;

type PositionValuation = Pick<
    GroupedHolding,
    'unitPrice' | 'priceCurrency' | 'nativeValueMinor' | 'nativeCurrency' | 'valueMinor' | 'valueDate' | 'valueSource'
>;

type PositionFlags = Pick<GroupedHolding, 'missingQuote' | 'stale' | 'missingRate' | 'estimated' | 'matured' | 'indexDataMissing'>;

const TITLE_NO_POSITION_FIELDS: Pick<
    GroupedHolding,
    'symbol' | 'assetId' | 'market' | 'quantity' | 'unitPrice' | 'priceCurrency' | 'missingQuote' | 'stale'
> = {
    symbol: null,
    assetId: null,
    market: null,
    quantity: null,
    unitPrice: null,
    priceCurrency: null,
    missingQuote: false,
    stale: false
};

function holdingKeyOf(subjectType: string, subjectId: string): string {
    return `${subjectType}:${subjectId}`;
}

function classLookupOf(classes: readonly HoldingClassRef[], assignments: readonly BrlSourceAssignment[]): ClassLookup {
    return {
        classesById: new Map<string, HoldingClassRef>(classes.map((item: HoldingClassRef): [string, HoldingClassRef] => [item.id, item])),
        classIdByHolding: new Map<string, string>(
            assignments.map((item: BrlSourceAssignment): [string, string] => [holdingKeyOf(item.subjectType, item.subjectId), item.classId])
        )
    };
}

function sourceAssetOf(asset: BrlSourceAsset): SourceAsset {
    return {
        id: asset.id,
        symbol: asset.symbol,
        name: asset.name,
        market: asset.market,
        typeGroup: asset.typeGroup,
        currency: asset.currency,
        quantityDecimals: asset.quantityDecimals,
        dollarExposure: asset.dollarExposure,
        assetKind: asset.assetKind,
        sector: null,
        issuerGroupId: null
    };
}

function isCountedPosition(position: BrlSourcePosition): boolean {
    return !position.isSample && !DecimalUtil.of(position.quantity).isZero();
}

function positionIdentityOf(position: BrlSourcePosition, asset: BrlSourceAsset, placement: ResolvedPlacement): PositionIdentity {
    return {
        kind: HOLDING_KINDS.position,
        id: position.id,
        group: placement.group,
        name: asset.name,
        symbol: asset.symbol,
        bank: null,
        product: null,
        assetId: asset.id,
        classId: placement.classId,
        market: asset.market,
        quantity: position.quantity
    };
}

function positionValuationOf(
    asset: BrlSourceAsset,
    chosen: ChosenPrice | null,
    nativeValueMinor: number,
    converted: Conversion
): PositionValuation {
    return {
        unitPrice: chosen?.price ?? null,
        priceCurrency: chosen?.currency ?? null,
        nativeValueMinor,
        nativeCurrency: asset.currency,
        valueMinor: converted.valueMinor,
        valueDate: chosen?.priceDate ?? null,
        valueSource: chosen?.valueSource === VALUE_SOURCES.manual ? 'manual_price' : 'quote'
    };
}

function positionFlagsOf(chosen: ChosenPrice | null, converted: Conversion): PositionFlags {
    return {
        missingQuote: chosen === null,
        stale: chosen?.stale === true,
        missingRate: converted.missingRate,
        estimated: false,
        matured: false,
        indexDataMissing: false
    };
}

function positionToGrouped(
    position: BrlSourcePosition,
    asset: BrlSourceAsset,
    chosen: ChosenPrice | null,
    placement: ResolvedPlacement,
    usdRate: PortfolioRate | null
): GroupedHolding {
    const nativeValueMinor: number = chosen === null ? 0 : nativeValueOf(position.quantity, chosen.price, asset.currency);
    const converted: Conversion = convertMinor(nativeValueMinor, asset.currency, BRL_CURRENCY, usdRate);
    return {
        ...positionIdentityOf(position, asset, placement),
        ...positionValuationOf(asset, chosen, nativeValueMinor, converted),
        ...positionFlagsOf(chosen, converted),
        snapshot: positionSnapshotOf(position.quantity, position.averagePrice)
    };
}

type TitleIdentity = Pick<GroupedHolding, 'kind' | 'id' | 'group' | 'name' | 'bank' | 'product' | 'classId'>;

function titleIdentityOf(title: BrlSourceTitle, placement: ResolvedPlacement): TitleIdentity {
    return {
        kind: HOLDING_KINDS.fixedIncome,
        id: title.id,
        group: placement.group,
        name: title.name,
        bank: title.bank,
        product: title.titleKind,
        classId: placement.classId
    };
}

function titleToGrouped(title: BrlSourceTitle, placement: ResolvedPlacement, usdRate: PortfolioRate | null): GroupedHolding {
    const converted: Conversion = convertMinor(title.valueMinor, title.currency, BRL_CURRENCY, usdRate);
    return {
        ...TITLE_NO_POSITION_FIELDS,
        ...titleIdentityOf(title, placement),
        nativeValueMinor: title.valueMinor,
        nativeCurrency: title.currency,
        valueMinor: converted.valueMinor,
        valueDate: title.asOf,
        valueSource: 'curve',
        missingRate: converted.missingRate,
        estimated: title.estimated,
        matured: title.matured,
        indexDataMissing: title.indexDataMissing,
        snapshot: titleSnapshotOf(title.appliedMinor, title.appliedAt, title.currency)
    };
}

function byAssetId<T extends { readonly assetId: string }>(items: readonly T[]): ReadonlyMap<string, T> {
    return new Map<string, T>(items.map((item: T): [string, T] => [item.assetId, item]));
}

function resolvePlacement(
    lookup: ClassLookup,
    subjectType: string,
    subjectId: string,
    suggestedClassKey: string | null,
    typeGroup: string
): ResolvedPlacement {
    const classId: string | null = lookup.classIdByHolding.get(holdingKeyOf(subjectType, subjectId)) ?? null;
    const assignedClass: HoldingClassRef | null = classId === null ? null : (lookup.classesById.get(classId) ?? null);
    return { classId, group: resolveHoldingGroup({ assignedClass, suggestedClassKey, typeGroup }) };
}

interface PositionLookup {
    readonly assets: ReadonlyMap<string, BrlSourceAsset>;
    readonly quotes: ReadonlyMap<string, BrlSourceQuote>;
    readonly manuals: ReadonlyMap<string, BrlSourceManualPrice>;
    readonly classes: ClassLookup;
    readonly usdRate: PortfolioRate | null;
}

function buildOnePosition(position: BrlSourcePosition, lookup: PositionLookup): GroupedHolding[] {
    const asset: BrlSourceAsset | undefined = lookup.assets.get(position.assetId);
    if (asset === undefined) {
        return [];
    }
    const chosen: ChosenPrice | null = chosenPriceOf(
        sourceAssetOf(asset),
        lookup.quotes.get(asset.id) ?? null,
        lookup.manuals.get(asset.id) ?? null
    );
    const placement: ResolvedPlacement = resolvePlacement(
        lookup.classes,
        HOLDING_KINDS.position,
        position.id,
        asset.suggestedClassKey,
        asset.typeGroup
    );
    return [positionToGrouped(position, asset, chosen, placement, lookup.usdRate)];
}

function buildPositions(source: BrlHoldingsSource, classes: ClassLookup): GroupedHolding[] {
    const lookup: PositionLookup = {
        assets: new Map<string, BrlSourceAsset>(source.assets.map((asset: BrlSourceAsset): [string, BrlSourceAsset] => [asset.id, asset])),
        quotes: byAssetId(source.quotes),
        manuals: byAssetId(source.manualPrices),
        classes,
        usdRate: source.usdRate
    };
    return source.positions
        .filter((position: BrlSourcePosition): boolean => isCountedPosition(position))
        .flatMap((position: BrlSourcePosition): GroupedHolding[] => buildOnePosition(position, lookup));
}

function buildTitles(source: BrlHoldingsSource, lookup: ClassLookup): GroupedHolding[] {
    return source.titles
        .filter((title: BrlSourceTitle): boolean => !title.isSample)
        .map((title: BrlSourceTitle): GroupedHolding => {
            const placement: ResolvedPlacement = resolvePlacement(
                lookup,
                HOLDING_KINDS.fixedIncome,
                title.id,
                null,
                FIXED_INCOME_TYPE_GROUP
            );
            return titleToGrouped(title, placement, source.usdRate);
        });
}

export function buildBrlHoldings(source: BrlHoldingsSource): GroupedHolding[] {
    const lookup: ClassLookup = classLookupOf(source.classes, source.assignments);
    return [...buildPositions(source, lookup), ...buildTitles(source, lookup)];
}
