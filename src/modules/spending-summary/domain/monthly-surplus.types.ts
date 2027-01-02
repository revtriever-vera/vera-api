import type { LedgerTransaction } from '../../transactions/services/transaction-reader.service';
import type { MonthCoverage } from './month-coverage.types';

export interface SurplusTransaction extends LedgerTransaction {
    readonly categoryKind: string | null;
    readonly categoryKey: string | null;
}

export const CARD_ISSUES = ['missing_card_statement', 'card_total_mismatch', 'ambiguous_card_payment'] as const;
export type CardIssue = (typeof CARD_ISSUES)[number];

export const SURPLUS_REASONS = ['incomplete_month', ...CARD_ISSUES, 'unverified_inflows'] as const;
export type SurplusReason = (typeof SURPLUS_REASONS)[number];

export const ENTRY_KINDS = ['income', 'expense', 'refund', 'unverified_inflow', 'card_payment'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export interface SurplusEntry {
    readonly transactionId: string;
    readonly accountId: string;
    readonly categoryId: string | null;
    readonly date: string;
    readonly description: string;
    readonly kind: EntryKind;
    readonly amountMinor: number;
    readonly countedMinor: number;
    readonly refundOfId: string | null;
    readonly cardIssue: CardIssue | null;
}

export interface MonthlySurplus {
    readonly status: 'certain' | 'partial' | 'no_income';
    readonly reasons: readonly SurplusReason[];
    readonly incomeMinor: number;
    readonly expensesMinor: number;
    readonly savedMinor: number | null;
    readonly undetailedCardMinor: number;
    readonly unverifiedInflowMinor: number;
    readonly coverage: MonthCoverage;
    readonly entries: readonly SurplusEntry[];
}
