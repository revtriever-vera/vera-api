import type { Insertable, Selectable } from 'kysely';
import type { InvestmentBalanceChanges, InvestmentBalances } from '../../../core/database/generated/database.types';
import type { HoldingSnapshot } from '../../portfolio/services/holding-groups.service';
import type { InvestmentBalance } from '../validation/investment-balances.schemas';

export type BalanceRow = Selectable<InvestmentBalances>;
export type NewBalance = Insertable<InvestmentBalances>;
export type BalanceChangeRow = Selectable<InvestmentBalanceChanges>;
export type { HoldingSnapshot };

export interface BalanceRecord {
    readonly balance: InvestmentBalance;
    readonly snapshot: HoldingSnapshot | null;
}

export const BALANCE_GROUPS = ['fixed_income', 'stocks', 'real_estate_funds', 'international', 'crypto'] as const;
export const BALANCE_SOURCES = ['manual', 'contribution', 'text', 'image'] as const;
export const REPLACED_KINDS = ['position', 'fixed_income'] as const;
export type BalanceGroup = (typeof BALANCE_GROUPS)[number];
export type BalanceSource = (typeof BALANCE_SOURCES)[number];
export type ReplacedKind = (typeof REPLACED_KINDS)[number];
