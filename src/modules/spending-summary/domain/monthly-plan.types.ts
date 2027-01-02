import type { Selectable } from 'kysely';
import type { SpendingMonthlyPlans } from '../../../core/database/generated/database.types';

export const MONTHLY_PLAN_KINDS = ['income', 'savings_goal'] as const;
export type MonthlyPlanKind = (typeof MONTHLY_PLAN_KINDS)[number];

export type MonthlyPlanRow = Selectable<SpendingMonthlyPlans>;

export interface MonthlyPlanValue {
    readonly amountMinor: number | null;
    readonly effectiveFrom: string | null;
    readonly revision: string | null;
}

export interface EffectiveMonthlyPlan {
    readonly income: MonthlyPlanValue;
    readonly savingsGoal: MonthlyPlanValue;
}

export interface MonthlyPlanChange {
    readonly month: string;
    readonly kind: MonthlyPlanKind;
    readonly amountMinor: number | null;
    readonly inherit: boolean;
    readonly expectedRevision: string | null;
}

export interface MonthlyPlanResult {
    readonly month: string;
    readonly kind: MonthlyPlanKind;
    readonly amountMinor: number | null;
    readonly effectiveFrom: string | null;
    readonly inherited: boolean;
    readonly previousAmountMinor: number | null;
    readonly previousInherited: boolean;
    readonly revision: string | null;
    readonly outcome: 'changed' | 'unchanged';
}

export interface MonthlyPlanExportEntry {
    readonly kind: MonthlyPlanKind;
    readonly effectiveFrom: string;
    readonly amountMinor: number | null;
}

export const EMPTY_PLAN_VALUE: MonthlyPlanValue = { amountMinor: null, effectiveFrom: null, revision: null };
export const NO_MONTHLY_PLAN: EffectiveMonthlyPlan = { income: EMPTY_PLAN_VALUE, savingsGoal: EMPTY_PLAN_VALUE };
