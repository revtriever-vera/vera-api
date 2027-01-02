import type { HoldingKind, PortfolioRate } from './portfolio.types';

export const INVESTMENT_GROUPS = ['fixed_income', 'stocks', 'real_estate_funds', 'international', 'crypto'] as const;

export type InvestmentGroup = (typeof INVESTMENT_GROUPS)[number];

export const GROUPED_HOLDING_VALUE_SOURCES = ['quote', 'manual_price', 'curve'] as const;

export type GroupedHoldingValueSource = (typeof GROUPED_HOLDING_VALUE_SOURCES)[number];

export const BRL_CURRENCY = 'BRL' as const;

export type HoldingSnapshot =
    | { readonly kind: 'position'; readonly quantity: string; readonly averagePrice: string | null }
    | { readonly kind: 'fixed_income'; readonly appliedMinor: number; readonly appliedAt: string; readonly currency: string };

export interface HoldingClassRef {
    readonly id: string;
    readonly systemKey: string | null;
    readonly aliasKeys: readonly string[];
}

export interface HoldingGroupInput {
    readonly assignedClass: HoldingClassRef | null;
    readonly suggestedClassKey: string | null;
    readonly typeGroup: string;
}

export interface BrlSourcePosition {
    readonly id: string;
    readonly assetId: string;
    readonly quantity: string;
    readonly averagePrice: string | null;
    readonly isSample: boolean;
}

export interface BrlSourceAsset {
    readonly id: string;
    readonly symbol: string;
    readonly name: string;
    readonly market: string;
    readonly typeGroup: string;
    readonly suggestedClassKey: string | null;
    readonly currency: string;
    readonly quantityDecimals: number;
    readonly dollarExposure: boolean;
    readonly assetKind: string;
}

export interface BrlSourceQuote {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly source: string;
    readonly stale: boolean;
}

export interface BrlSourceManualPrice {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly stale: boolean;
}

export interface BrlSourceTitle {
    readonly id: string;
    readonly name: string;
    readonly titleKind: string;
    readonly bank: string | null;
    readonly appliedMinor: number;
    readonly appliedAt: string;
    readonly valueMinor: number;
    readonly currency: string;
    readonly asOf: string;
    readonly estimated: boolean;
    readonly matured: boolean;
    readonly indexDataMissing: boolean;
    readonly isSample: boolean;
}

export interface BrlSourceAssignment {
    readonly subjectType: string;
    readonly subjectId: string;
    readonly classId: string;
}

export interface BrlHoldingsSource {
    readonly positions: readonly BrlSourcePosition[];
    readonly assets: readonly BrlSourceAsset[];
    readonly quotes: readonly BrlSourceQuote[];
    readonly manualPrices: readonly BrlSourceManualPrice[];
    readonly titles: readonly BrlSourceTitle[];
    readonly classes: readonly HoldingClassRef[];
    readonly assignments: readonly BrlSourceAssignment[];
    readonly usdRate: PortfolioRate | null;
}

export interface GroupedHolding {
    readonly kind: HoldingKind;
    readonly id: string;
    readonly group: InvestmentGroup;
    readonly name: string;
    readonly symbol: string | null;
    readonly bank: string | null;
    readonly product: string | null;
    readonly assetId: string | null;
    readonly classId: string | null;
    readonly market: string | null;
    readonly quantity: string | null;
    readonly unitPrice: string | null;
    readonly priceCurrency: string | null;
    readonly nativeValueMinor: number;
    readonly nativeCurrency: string;
    readonly valueMinor: number;
    readonly valueDate: string | null;
    readonly valueSource: GroupedHoldingValueSource;
    readonly missingQuote: boolean;
    readonly stale: boolean;
    readonly missingRate: boolean;
    readonly estimated: boolean;
    readonly matured: boolean;
    readonly indexDataMissing: boolean;
    readonly snapshot: HoldingSnapshot;
}

export interface HoldingTarget {
    readonly kind: HoldingKind;
    readonly id: string;
    readonly group: InvestmentGroup;
    readonly name: string;
    readonly symbol: string | null;
    readonly snapshot: HoldingSnapshot;
}

export interface GroupedTitleDetails {
    readonly kind: string;
    readonly holderUserId: string | null;
    readonly issuerId: string | null;
    readonly currency: string;
    readonly matured: boolean;
}

export interface GroupedHoldingsSnapshot {
    readonly onlyHolderUserId: string | null;
    readonly titles: ReadonlyMap<string, GroupedTitleDetails>;
    readonly asOf: string;
    readonly usdRate: PortfolioRate | null;
    readonly holdings: readonly GroupedHolding[];
}
