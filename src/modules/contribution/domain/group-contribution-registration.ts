import { BRL_CURRENCY, INVESTMENT_GROUPS, InvestmentGroup } from '../../portfolio/services/holding-groups.service';
import { RegisterGroupContributionResponse } from '../validation/group-contribution-register.schemas';
import {
    GroupContributionAllocation,
    GroupContributionExportItem,
    GroupContributionRegistration,
    RegisteredGroupContributionAllocation
} from './group-contribution-registration.types';
import { GroupContributionState } from './group-targets.types';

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
        return other !== undefined && other.group === item.group && other.amountMinor === item.amountMinor;
    });
}

export function sameIdSet(expected: readonly string[], received: readonly string[]): boolean {
    const receivedSet: ReadonlySet<string> = new Set(received);
    if (expected.length !== received.length || receivedSet.size !== expected.length) {
        return false;
    }
    return expected.every((id: string): boolean => receivedSet.has(id));
}

export function registrationMatchesRequest(
    existing: GroupContributionRegistration,
    amountMinor: number,
    allocations: readonly GroupContributionAllocation[],
    requestedValueDate: string | null
): boolean {
    return (
        existing.amountMinor === amountMinor &&
        existing.requestedValueDate === requestedValueDate &&
        sameAllocations(existing.allocations, allocations)
    );
}

export function registrationResponseOf(registration: GroupContributionRegistration): RegisterGroupContributionResponse {
    return {
        requestId: registration.requestId,
        currency: BRL_CURRENCY,
        amountMinor: registration.amountMinor,
        valueDate: registration.valueDate,
        totalBeforeMinor: registration.totalBeforeMinor,
        totalAfterMinor: registration.totalAfterMinor,
        allocations: [...registration.allocations],
        undo: {
            changeId: registration.changeId,
            balanceIds: registration.allocations.map((item: RegisteredGroupContributionAllocation): string => item.balanceId)
        }
    };
}

export function registrationExportItemOf(registration: GroupContributionRegistration): GroupContributionExportItem {
    return {
        requestId: registration.requestId,
        changeId: registration.changeId,
        currency: BRL_CURRENCY,
        amountMinor: registration.amountMinor,
        valueDate: registration.valueDate,
        totalBeforeMinor: registration.totalBeforeMinor,
        totalAfterMinor: registration.totalAfterMinor,
        allocations: [...registration.allocations],
        createdAt: registration.createdAt,
        undoneAt: registration.undoneAt
    };
}
