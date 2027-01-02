import { RequestBalanceRecord } from '../../investment-balances/services/investment-balances.service';
import { INVESTMENT_GROUPS, InvestmentGroup } from '../../portfolio/services/holding-groups.service';
import { RegisterGroupContributionResponse } from '../validation/group-targets.schemas';
import { GroupContributionState } from './group-targets.types';

export interface GroupContributionAllocation {
    readonly group: InvestmentGroup;
    readonly amountMinor: number;
}

export function canonicalAllocationsOf(items: readonly GroupContributionAllocation[]): GroupContributionAllocation[] {
    const byGroup: ReadonlyMap<InvestmentGroup, number> = new Map<InvestmentGroup, number>(
        items.map((item: GroupContributionAllocation): [InvestmentGroup, number] => [item.group, item.amountMinor])
    );
    return INVESTMENT_GROUPS.flatMap((group: InvestmentGroup): GroupContributionAllocation[] => {
        const amountMinor: number | undefined = byGroup.get(group);
        return amountMinor === undefined ? [] : [{ group, amountMinor }];
    });
}

export function fundedAllocationsOf(groups: readonly GroupContributionState[]): GroupContributionAllocation[] {
    return groups
        .filter((item: GroupContributionState): boolean => item.amountMinor > 0)
        .map((item: GroupContributionState): GroupContributionAllocation => ({ group: item.group, amountMinor: item.amountMinor }));
}

export function sumAllocations(items: readonly GroupContributionAllocation[]): number {
    return items.reduce((sum: number, item: GroupContributionAllocation): number => sum + item.amountMinor, 0);
}

export function sameAllocations(left: readonly GroupContributionAllocation[], right: readonly GroupContributionAllocation[]): boolean {
    if (left.length !== right.length) {
        return false;
    }
    return left.every((item: GroupContributionAllocation, index: number): boolean => {
        const other: GroupContributionAllocation | undefined = right[index];
        return other?.group === item.group && other.amountMinor === item.amountMinor;
    });
}

export function existingMatchesRequest(
    existing: readonly RequestBalanceRecord[],
    amountMinor: number,
    allocations: readonly GroupContributionAllocation[],
    valueDate: string
): boolean {
    if (existing.length !== allocations.length || sumAllocations(allocations) !== amountMinor) {
        return false;
    }
    const byGroup: ReadonlyMap<InvestmentGroup, RequestBalanceRecord> = new Map<InvestmentGroup, RequestBalanceRecord>(
        existing.map((row: RequestBalanceRecord): [InvestmentGroup, RequestBalanceRecord] => [row.group, row])
    );
    return allocations.every((item: GroupContributionAllocation): boolean => {
        const row: RequestBalanceRecord | undefined = byGroup.get(item.group);
        return row?.valueMinor === item.amountMinor && row.valueDate === valueDate;
    });
}

export function activeBatchUndoOf(existing: readonly RequestBalanceRecord[], requestId: string): RegisterGroupContributionResponse | null {
    if (existing.length === 0 || existing.some((row: RequestBalanceRecord): boolean => row.deleted || row.changeId !== requestId)) {
        return null;
    }
    const byGroup: ReadonlyMap<InvestmentGroup, RequestBalanceRecord> = new Map<InvestmentGroup, RequestBalanceRecord>(
        existing.map((row: RequestBalanceRecord): [InvestmentGroup, RequestBalanceRecord] => [row.group, row])
    );
    const balanceIds: string[] = INVESTMENT_GROUPS.flatMap((group: InvestmentGroup): string[] => {
        const row: RequestBalanceRecord | undefined = byGroup.get(group);
        return row === undefined ? [] : [row.id];
    });
    return { changeId: requestId, balanceIds };
}
