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
    unknownCost: 'unknown_cost',
    bonusCost: 'bonus_cost'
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

export const ETF_CLASSES = { fixedIncome: 'fixed_income', variableIncome: 'variable_income' } as const;
export type EtfClass = (typeof ETF_CLASSES)[keyof typeof ETF_CLASSES];

export interface ReportedAsset {
    readonly id: string;
    readonly symbol: string;
    readonly name: string;
    readonly kind: ReportedAssetKind;
    readonly currency: string;
    readonly issuerCnpj: string | null;
    readonly etfClass: EtfClass | null;
}

export interface DeclarationCode {
    readonly group: string;
    readonly code: string;
}

export interface IncomeCodes {
    readonly dividend: string;
    readonly jcp: string;
    readonly fiiIncome: string;
}

export interface DeclarationCodesTable {
    readonly exercise: number;
    readonly checkedOn: string;
    readonly stock: DeclarationCode;
    readonly fii: DeclarationCode;
    readonly bdr: DeclarationCode;
    readonly variableIncomeEtf: DeclarationCode;
    readonly fixedIncomeEtf: DeclarationCode;
    readonly income: IncomeCodes;
}

export interface CodesFrom {
    readonly exercise: number;
    readonly checkedOn: string;
    readonly declarationExercise: number;
}

export const STATEMENT_REASONS = {
    fixedIncome: 'fixed_income',
    treasury: 'treasury',
    fund: 'fund',
    crypto: 'crypto',
    foreign: 'foreign'
} as const;
export type StatementReason = (typeof STATEMENT_REASONS)[keyof typeof STATEMENT_REASONS];

export interface FromStatementItem {
    readonly label: string;
    readonly institution: string | null;
    readonly reason: StatementReason;
}

export interface HeldElsewhere extends FromStatementItem {
    readonly holderUserId: string | null;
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

export interface HoldingReport extends HoldingOrigin {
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

export interface AssetDeclaration {
    readonly group: string | null;
    readonly code: string | null;
    readonly issuerCnpj: string | null;
    readonly description: string | null;
}

export type TaxReportAsset = HoldingReport & AssetDeclaration;

export const INCOME_SHEETS = { exempt: 'exempt', exclusive: 'exclusive', review: 'review' } as const;
export type IncomeSheet = (typeof INCOME_SHEETS)[keyof typeof INCOME_SHEETS];

export const INCOME_REVIEW_REASONS = {
    bdrIncome: 'bdr_income',
    etfIncome: 'etf_income',
    stockOtherIncome: 'stock_other_income',
    fiiOtherIncome: 'fii_other_income',
    interestOrStaking: 'interest_or_staking',
    outsideB3: 'outside_b3'
} as const;
export type IncomeReviewReason = (typeof INCOME_REVIEW_REASONS)[keyof typeof INCOME_REVIEW_REASONS];

export const INCOME_SOURCES = { statement: 'statement', none: 'none' } as const;
export type IncomeSource = (typeof INCOME_SOURCES)[keyof typeof INCOME_SOURCES];

export interface PayerAsset {
    readonly id: string;
    readonly symbol: string;
    readonly name: string;
    readonly kind: ReportedAssetKind | null;
    readonly issuerCnpj: string | null;
}

export interface IncomeLine {
    readonly sheet: IncomeSheet;
    readonly code: string | null;
    readonly reason: IncomeReviewReason | null;
    readonly label: string;
}

export interface IncomePayer {
    readonly assetId: string;
    readonly symbol: string;
    readonly name: string;
    readonly issuerCnpj: string | null;
    readonly amountMinor: number;
    readonly withholdingLikely: boolean;
}

export interface IncomeGroup extends IncomeLine {
    readonly payers: IncomePayer[];
}

export interface HolderIncome {
    readonly source: IncomeSource;
    readonly groups: IncomeGroup[];
}

export interface SaleMonth {
    readonly month: string;
    readonly stocksSoldMinor: number;
    readonly otherSoldMinor: number;
    readonly review: boolean;
    readonly unknownAmount: boolean;
}

export interface TaxReportHolder {
    readonly holderUserId: string | null;
    readonly assets: TaxReportAsset[];
    readonly fromStatements: FromStatementItem[];
    readonly income: HolderIncome;
    readonly saleMonths: SaleMonth[];
}

export interface TaxReport extends YearRange {
    readonly year: number;
    readonly partial: boolean;
    readonly codesFrom: CodesFrom;
    readonly holders: TaxReportHolder[];
}
