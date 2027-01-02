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
    GroupAllocationItem,
    GroupContributionPlan,
    GroupContributionState,
    GroupTargetItem,
    GroupTargetMap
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

function blockedReasonOf(item: UnifiedPortfolioItem): BlockedItemReason | null {
    if (item.uncertain) {
        return 'uncertain_balance';
    }
    if (item.missingQuote) {
        return 'missing_quote';
    }
    return item.missingRate ? 'missing_rate' : null;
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

function amountsFor(values: readonly number[], targets: GroupTargetMap, amountMinor: number | null): readonly number[] {
    if (amountMinor === null) {
        return INVESTMENT_GROUPS.map((): number => 0);
    }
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

function allocationsFrom(states: readonly GroupContributionState[]): GroupAllocationItem[] {
    return states
        .filter((state: GroupContributionState): boolean => state.amountMinor > 0)
        .sort((left: GroupContributionState, right: GroupContributionState): number => right.amountMinor - left.amountMinor)
        .map((state: GroupContributionState): GroupAllocationItem => ({
            group: state.group,
            amountMinor: state.amountMinor,
            valueBeforeMinor: state.valueBeforeMinor,
            valueAfterMinor: state.valueAfterMinor,
            shareBeforeBps: state.shareBeforeBps,
            shareAfterBps: state.shareAfterBps,
            targetBps: state.targetBps
        }));
}

function blockedPlan(portfolio: UnifiedPortfolio, amountMinor: number | null, blockedItems: BlockedPortfolioItem[]): GroupContributionPlan {
    return {
        status: 'uncertain_balances',
        currency: BRL_CURRENCY,
        amountMinor,
        totalBeforeMinor: portfolio.totalMinor,
        totalAfterMinor: null,
        priorityGroup: null,
        allocations: [],
        groups: [],
        blockedItems,
        suggestedTargets: null
    };
}

function readyPlan(
    input: GroupContributionInput,
    values: readonly number[],
    states: GroupContributionState[],
    totalAfterMinor: number
): GroupContributionPlan {
    return {
        status: 'ready',
        currency: BRL_CURRENCY,
        amountMinor: input.amountMinor,
        totalBeforeMinor: input.portfolio.totalMinor,
        totalAfterMinor,
        priorityGroup: farthestGroupOf(values, input.targets, input.portfolio.totalMinor),
        allocations: allocationsFrom(states),
        groups: states,
        blockedItems: [],
        suggestedTargets: null
    };
}

export function missingSplitPlan(amountMinor: number | null, suggestedTargets: GroupTargetItem[] | null): GroupContributionPlan {
    return {
        status: 'missing_split',
        currency: BRL_CURRENCY,
        amountMinor,
        totalBeforeMinor: null,
        totalAfterMinor: null,
        priorityGroup: null,
        allocations: [],
        groups: [],
        blockedItems: [],
        suggestedTargets
    };
}

export function buildGroupContribution(input: GroupContributionInput): GroupContributionPlan {
    const blockedItems: BlockedPortfolioItem[] = blockedItemsOf(input.portfolio);
    if (blockedItems.length > 0) {
        return blockedPlan(input.portfolio, input.amountMinor, blockedItems);
    }
    const byGroup: ReadonlyMap<InvestmentGroup, UnifiedGroupSummary> = new Map<InvestmentGroup, UnifiedGroupSummary>(
        input.portfolio.groups.map((group: UnifiedGroupSummary): [InvestmentGroup, UnifiedGroupSummary] => [group.group, group])
    );
    const values: number[] = INVESTMENT_GROUPS.map((group: InvestmentGroup): number => byGroup.get(group)?.valueMinor ?? 0);
    const beforeShares: number[] = INVESTMENT_GROUPS.map((group: InvestmentGroup): number => byGroup.get(group)?.shareBps ?? 0);
    const amounts: readonly number[] = amountsFor(values, input.targets, input.amountMinor);
    const totalAfterMinor: number = input.portfolio.totalMinor + (input.amountMinor ?? 0);
    const states: GroupContributionState[] = buildStates(values, beforeShares, amounts, input.targets, totalAfterMinor);
    return readyPlan(input, values, states, totalAfterMinor);
}
