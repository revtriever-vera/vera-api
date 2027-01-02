import { Decimal, DecimalUtil } from '../../../shared/utils/decimal.util';
import { BRL_CURRENCY, INVESTMENT_GROUPS, InvestmentGroup } from '../../portfolio/services/holding-groups.service';
import { sharesBpsOf } from '../../portfolio/services/portfolio-snapshot.service';
import type {
    UnifiedGroupSummary,
    UnifiedPortfolio,
    UnifiedPortfolioItem
} from '../../unified-portfolio/services/unified-portfolio.service';
import { allocate, AllocationItem } from './allocate';
import {
    BlockedItemReason,
    BlockedPortfolioItem,
    GROUP_TARGET_TOTAL_BPS,
    GroupContributionPlan,
    GroupContributionState,
    GroupTargetItem,
    GroupTargetMap,
    MissingSplitContributionPlan,
    ReadyGroupContributionPlan,
    UncertainBalancesContributionPlan
} from './group-targets.types';

export interface GroupContributionInput {
    readonly portfolio: UnifiedPortfolio;
    readonly targets: GroupTargetMap;
    readonly amountMinor: number | null;
}

interface GroupCandidate {
    readonly group: InvestmentGroup;
    readonly gap: Decimal;
    readonly targetBps: number;
    readonly index: number;
}

interface ReadyPlanInput {
    readonly portfolio: UnifiedPortfolio;
    readonly byGroup: ReadonlyMap<InvestmentGroup, UnifiedGroupSummary>;
    readonly values: readonly number[];
    readonly targets: GroupTargetMap;
    readonly amountMinor: number;
    readonly priorityGroup: InvestmentGroup;
}

function blockedReasonOf(item: UnifiedPortfolioItem): BlockedItemReason | null {
    if (item.uncertain) {
        return 'uncertain_balance';
    }
    if (item.missingQuote) {
        return 'missing_quote';
    }
    if (item.missingRate) {
        return 'missing_rate';
    }
    return item.indexDataMissing ? 'missing_index' : null;
}

function toBlockedItem(item: UnifiedPortfolioItem, reason: BlockedItemReason): BlockedPortfolioItem {
    return {
        kind: item.kind,
        id: item.id,
        group: item.group,
        name: item.name,
        symbol: item.symbol,
        bank: item.bank,
        product: item.product,
        reason
    };
}

export function blockedItemsOf(portfolio: UnifiedPortfolio): BlockedPortfolioItem[] {
    const items: UnifiedPortfolioItem[] = portfolio.groups.flatMap((group: UnifiedGroupSummary): UnifiedPortfolioItem[] => group.items);
    return items.flatMap((item: UnifiedPortfolioItem): BlockedPortfolioItem[] => {
        const reason: BlockedItemReason | null = blockedReasonOf(item);
        return reason === null ? [] : [toBlockedItem(item, reason)];
    });
}

function gapOf(valueMinor: number, targetBps: number, totalMinor: number): Decimal {
    if (totalMinor <= 0) {
        return DecimalUtil.of(targetBps);
    }
    return DecimalUtil.of(targetBps).minus(DecimalUtil.of(valueMinor).mul(GROUP_TARGET_TOTAL_BPS).div(totalMinor));
}

function isFarther(candidate: GroupCandidate, current: GroupCandidate): boolean {
    const byGap: number = candidate.gap.comparedTo(current.gap);
    if (byGap !== 0) {
        return byGap > 0;
    }
    const byTarget: number = candidate.targetBps - current.targetBps;
    return byTarget !== 0 ? byTarget > 0 : candidate.index < current.index;
}

function farthestGroupOf(values: readonly number[], targets: GroupTargetMap, totalMinor: number): InvestmentGroup {
    const candidates: GroupCandidate[] = INVESTMENT_GROUPS.flatMap((group: InvestmentGroup, index: number): GroupCandidate[] => {
        const targetBps: number = targets[group];
        if (targetBps <= 0) {
            return [];
        }
        return [{ group, gap: gapOf(values[index] ?? 0, targetBps, totalMinor), targetBps, index }];
    });
    const first: GroupCandidate | undefined = candidates[0];
    if (first === undefined) {
        return INVESTMENT_GROUPS[0];
    }
    return candidates.reduce(
        (best: GroupCandidate, candidate: GroupCandidate): GroupCandidate => (isFarther(candidate, best) ? candidate : best),
        first
    ).group;
}

function amountsFor(values: readonly number[], targets: GroupTargetMap, amountMinor: number): readonly number[] {
    const items: AllocationItem[] = INVESTMENT_GROUPS.map((group: InvestmentGroup, index: number): AllocationItem => ({
        key: group,
        currentMinor: values[index] ?? 0,
        targetBps: targets[group]
    }));
    return allocate(amountMinor, items);
}

function buildStates(
    values: readonly number[],
    beforeShares: readonly number[],
    amounts: readonly number[],
    targets: GroupTargetMap,
    totalAfterMinor: number
): GroupContributionState[] {
    const afterValues: number[] = values.map((value: number, index: number): number => value + (amounts[index] ?? 0));
    const afterShares: number[] = sharesBpsOf(afterValues, totalAfterMinor);
    return INVESTMENT_GROUPS.map((group: InvestmentGroup, index: number): GroupContributionState => ({
        group,
        targetBps: targets[group],
        valueBeforeMinor: values[index] ?? 0,
        valueAfterMinor: afterValues[index] ?? 0,
        shareBeforeBps: beforeShares[index] ?? 0,
        shareAfterBps: afterShares[index] ?? 0,
        amountMinor: amounts[index] ?? 0
    }));
}

function blockedPlan(blockedItems: BlockedPortfolioItem[]): UncertainBalancesContributionPlan {
    return {
        status: 'uncertain_balances',
        blockedItems
    };
}

function readyPlan(input: ReadyPlanInput): ReadyGroupContributionPlan {
    const beforeShares: number[] = INVESTMENT_GROUPS.map((group: InvestmentGroup): number => input.byGroup.get(group)?.shareBps ?? 0);
    const amounts: readonly number[] = amountsFor(input.values, input.targets, input.amountMinor);
    const totalAfterMinor: number = input.portfolio.totalMinor + input.amountMinor;
    const groups: GroupContributionState[] = buildStates(input.values, beforeShares, amounts, input.targets, totalAfterMinor);
    return {
        status: 'ready',
        currency: BRL_CURRENCY,
        amountMinor: input.amountMinor,
        totalBeforeMinor: input.portfolio.totalMinor,
        totalAfterMinor,
        priorityGroup: input.priorityGroup,
        groups
    };
}

export function missingSplitPlan(suggestedTargets: GroupTargetItem[] | null): MissingSplitContributionPlan {
    return {
        status: 'missing_split',
        suggestedTargets
    };
}

export function buildGroupContribution(input: GroupContributionInput): GroupContributionPlan {
    const blockedItems: BlockedPortfolioItem[] = blockedItemsOf(input.portfolio);
    if (blockedItems.length > 0) {
        return blockedPlan(blockedItems);
    }
    const byGroup: ReadonlyMap<InvestmentGroup, UnifiedGroupSummary> = new Map<InvestmentGroup, UnifiedGroupSummary>(
        input.portfolio.groups.map((group: UnifiedGroupSummary): [InvestmentGroup, UnifiedGroupSummary] => [group.group, group])
    );
    const values: number[] = INVESTMENT_GROUPS.map((group: InvestmentGroup): number => byGroup.get(group)?.valueMinor ?? 0);
    const priorityGroup: InvestmentGroup = farthestGroupOf(values, input.targets, input.portfolio.totalMinor);
    if (input.amountMinor === null) {
        return { status: 'group_only', priorityGroup };
    }
    return readyPlan({
        portfolio: input.portfolio,
        byGroup,
        values,
        targets: input.targets,
        amountMinor: input.amountMinor,
        priorityGroup
    });
}
