export const REPORTED_ASSET_KINDS = { stock: 'stock', fii: 'fii', etf: 'etf', bdr: 'bdr' } as const;
export type ReportedAssetKind = (typeof REPORTED_ASSET_KINDS)[keyof typeof REPORTED_ASSET_KINDS];

export const REPORTED_MARKET: string = 'B3';
export const REPORTED_CURRENCY: string = 'BRL';

export const HOLDING_STATUSES = {
    verified: 'verified',
    incompleteHistory: 'incomplete_history',
    noHistory: 'no_history'
} as const;
export type HoldingStatus = (typeof HOLDING_STATUSES)[keyof typeof HOLDING_STATUSES];

export const STATUS_REASONS = {
    sellExceedsPosition: 'sell_exceeds_position',
    positionMismatch: 'position_mismatch',
    unknownCost: 'unknown_cost'
} as const;
export type StatusReason = (typeof STATUS_REASONS)[keyof typeof STATUS_REASONS];

export interface ReportWindow {
    readonly year: number;
    readonly previousDate: string;
    readonly currentDate: string;
    readonly partial: boolean;
}

export interface YearRange {
    readonly minYear: number;
    readonly maxYear: number;
}

export interface ReportedAsset {
    readonly id: string;
    readonly symbol: string;
    readonly name: string;
    readonly kind: ReportedAssetKind;
    readonly currency: string;
}

export interface DatedHolding {
    readonly date: string;
    readonly quantity: string;
    readonly costMinor: number | null;
}

export interface CurrentHolding {
    readonly quantity: string;
    readonly costMinor: number | null;
}

export interface HoldingOrigin {
    readonly operationsCount: number;
    readonly firstTradeDate: string | null;
    readonly lastTradeDate: string | null;
}

export interface TaxReportAsset extends HoldingOrigin {
    readonly assetId: string;
    readonly symbol: string;
    readonly name: string;
    readonly kind: ReportedAssetKind;
    readonly previous: DatedHolding | null;
    readonly current: DatedHolding | null;
    readonly today: CurrentHolding | null;
    readonly status: HoldingStatus;
    readonly reason: StatusReason | null;
}

export interface TaxReportHolder {
    readonly holderUserId: string | null;
    readonly assets: TaxReportAsset[];
}

export interface TaxReport {
    readonly year: number;
    readonly partial: boolean;
    readonly holders: TaxReportHolder[];
}
