import type {
    BalanceGroup,
    BalanceRecord,
    BalanceSource,
    ReplacedTarget
} from '../../investment-balances/services/investment-balances.service';
import type { GroupedHolding, HoldingKind, PortfolioRate } from '../../portfolio/services/holding-groups.service';

export const UNIFIED_ITEM_KINDS = ['position', 'fixed_income', 'balance'] as const;
export const UNIFIED_VALUE_SOURCES = ['quote', 'manual_price', 'curve', 'balance'] as const;
export const REPLACED_BY_REASONS = ['item_balance', 'group_total'] as const;

export type UnifiedItemKind = (typeof UNIFIED_ITEM_KINDS)[number];
export type UnifiedValueSource = (typeof UNIFIED_VALUE_SOURCES)[number];
export type ReplacedByReason = (typeof REPLACED_BY_REASONS)[number];

export interface UnifiedPortfolioInput {
    readonly asOf: string;
    readonly usdRate: PortfolioRate | null;
    readonly holdings: readonly GroupedHolding[];
    readonly balances: readonly BalanceRecord[];
}

export interface UnifiedPortfolioItem {
    readonly kind: UnifiedItemKind;
    readonly id: string;
    readonly group: BalanceGroup;
    readonly name: string | null;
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
    readonly valueSource: UnifiedValueSource;
    readonly balanceSource: BalanceSource | null;
    readonly isGroupTotal: boolean;
    readonly uncertain: boolean;
    readonly missingQuote: boolean;
    readonly stale: boolean;
    readonly missingRate: boolean;
    readonly estimated: boolean;
    readonly matured: boolean;
    readonly indexDataMissing: boolean;
    readonly replaces: ReplacedTarget | null;
}

export interface UnifiedReplacedItem {
    readonly kind: HoldingKind;
    readonly id: string;
    readonly name: string;
    readonly symbol: string | null;
    readonly valueMinor: number | null;
    readonly valueDate: string | null;
    readonly missingQuote: boolean;
    readonly missingRate: boolean;
    readonly replacedBy: ReplacedByReason;
    readonly replacedByBalanceId: string;
}

export interface UnifiedGroupSummary {
    readonly group: BalanceGroup;
    readonly valueMinor: number;
    readonly shareBps: number;
    readonly hasGroupTotal: boolean;
    readonly items: UnifiedPortfolioItem[];
    readonly replacedItems: UnifiedReplacedItem[];
}

export interface UnifiedPortfolioQuality {
    readonly missingQuotes: number;
    readonly staleQuotes: number;
    readonly missingRates: number;
    readonly estimatedFixedIncome: number;
    readonly indexDataMissing: number;
    readonly uncertainBalances: number;
}

export interface UnifiedPortfolio {
    readonly currency: 'BRL';
    readonly asOf: string;
    readonly empty: boolean;
    readonly totalMinor: number;
    readonly usdRate: PortfolioRate | null;
    readonly groups: UnifiedGroupSummary[];
    readonly quality: UnifiedPortfolioQuality;
}
