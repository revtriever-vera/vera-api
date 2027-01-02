import type { Insertable, Selectable } from 'kysely';
import type { PortfolioGroupTargets } from '../../../core/database/generated/database.types';
import type { InvestmentGroup } from '../../portfolio/services/holding-groups.service';
import type { UnifiedItemKind } from '../../unified-portfolio/services/unified-portfolio.service';

export type GroupTargetsRow = Selectable<PortfolioGroupTargets>;
export type NewGroupTargetsRow = Insertable<PortfolioGroupTargets>;

export const GROUP_TARGET_TOTAL_BPS = 10_000;

export const BLOCKED_ITEM_REASONS = ['uncertain_balance', 'missing_quote', 'missing_rate', 'missing_index'] as const;
export type BlockedItemReason = (typeof BLOCKED_ITEM_REASONS)[number];

export type GroupTargetMap = Readonly<Record<InvestmentGroup, number>>;

export interface GroupTargetItem {
    readonly group: InvestmentGroup;
    readonly targetBps: number;
}

export interface GroupTargetsColumns {
    readonly fixedIncomeBps: number;
    readonly stocksBps: number;
    readonly realEstateFundsBps: number;
    readonly internationalBps: number;
    readonly cryptoBps: number;
}

export type GroupTargetsInverse = { readonly kind: 'empty' } | { readonly kind: 'targets'; readonly targets: GroupTargetMap };

export type PendingGroupTargetsChange = { readonly changeId: string } & GroupTargetsInverse;

export interface GroupTargetsState {
    readonly targets: GroupTargetItem[];
    readonly updatedAt: string;
}

export interface GroupTargetsExport {
    readonly targets: GroupTargetItem[] | null;
    readonly updatedAt: string | null;
    readonly pendingChange: PendingGroupTargetsChange | null;
}

export interface GroupTargetsUndoRef {
    readonly changeId: string;
}

export interface GroupTargetsRead {
    readonly chosen: boolean;
    readonly targets: GroupTargetItem[] | null;
    readonly suggestedTargets: GroupTargetItem[] | null;
    readonly updatedAt: string | null;
}

export interface GroupTargetsWriteResult {
    readonly targets: GroupTargetItem[];
    readonly updatedAt: string;
    readonly undo: GroupTargetsUndoRef;
}

export interface GroupTargetsUndoResult {
    readonly reverted: boolean;
    readonly skipped: boolean;
    readonly targets: GroupTargetItem[] | null;
}

export interface BlockedPortfolioItem {
    readonly kind: UnifiedItemKind;
    readonly id: string;
    readonly group: InvestmentGroup;
    readonly name: string | null;
    readonly symbol: string | null;
    readonly bank: string | null;
    readonly product: string | null;
    readonly reason: BlockedItemReason;
}

export interface GroupContributionState {
    readonly group: InvestmentGroup;
    readonly targetBps: number;
    readonly valueBeforeMinor: number;
    readonly valueAfterMinor: number;
    readonly shareBeforeBps: number;
    readonly shareAfterBps: number;
    readonly amountMinor: number;
}

export interface ReadyGroupContributionPlan {
    readonly status: 'ready';
    readonly currency: 'BRL';
    readonly amountMinor: number;
    readonly totalBeforeMinor: number;
    readonly totalAfterMinor: number;
    readonly priorityGroup: InvestmentGroup;
    readonly groups: GroupContributionState[];
}

export interface GroupOnlyContributionPlan {
    readonly status: 'group_only';
    readonly priorityGroup: InvestmentGroup;
}

export interface MissingSplitContributionPlan {
    readonly status: 'missing_split';
    readonly suggestedTargets: GroupTargetItem[] | null;
}

export interface UncertainBalancesContributionPlan {
    readonly status: 'uncertain_balances';
    readonly blockedItems: BlockedPortfolioItem[];
}

export type GroupContributionPlan =
    ReadyGroupContributionPlan | GroupOnlyContributionPlan | MissingSplitContributionPlan | UncertainBalancesContributionPlan;

export type GroupContributionStatus = GroupContributionPlan['status'];
