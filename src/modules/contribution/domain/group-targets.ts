import { HoldingClassRef, INVESTMENT_GROUPS, InvestmentGroup, resolveClassGroup } from '../../portfolio/services/holding-groups.service';
import { GroupTargetsMustSum100Error } from './contribution.errors';
import { GROUP_TARGET_TOTAL_BPS, GroupTargetItem, GroupTargetMap, GroupTargetsColumns, GroupTargetsRow } from './group-targets.types';

export interface LegacyClassTarget extends HoldingClassRef {
    readonly targetBps: number;
}

function mapFromEntries(byGroup: ReadonlyMap<InvestmentGroup, number>): GroupTargetMap {
    return {
        fixed_income: byGroup.get('fixed_income') ?? 0,
        stocks: byGroup.get('stocks') ?? 0,
        real_estate_funds: byGroup.get('real_estate_funds') ?? 0,
        international: byGroup.get('international') ?? 0,
        crypto: byGroup.get('crypto') ?? 0
    };
}

function sumTargets(targets: GroupTargetMap): number {
    return INVESTMENT_GROUPS.reduce((total: number, group: InvestmentGroup): number => total + targets[group], 0);
}

export function resolveGroupTargets(inputs: readonly GroupTargetItem[]): GroupTargetMap {
    const byGroup: Map<InvestmentGroup, number> = new Map<InvestmentGroup, number>(
        inputs.map((input: GroupTargetItem): [InvestmentGroup, number] => [input.group, input.targetBps])
    );
    const targets: GroupTargetMap = mapFromEntries(byGroup);
    const sumBps: number = sumTargets(targets);
    if (sumBps !== GROUP_TARGET_TOTAL_BPS) {
        throw new GroupTargetsMustSum100Error(sumBps);
    }
    return targets;
}

export function toGroupTargetItems(targets: GroupTargetMap): GroupTargetItem[] {
    return INVESTMENT_GROUPS.map((group: InvestmentGroup): GroupTargetItem => ({ group, targetBps: targets[group] }));
}

export function targetsFromRow(row: GroupTargetsRow): GroupTargetMap {
    return {
        fixed_income: row.fixedIncomeBps,
        stocks: row.stocksBps,
        real_estate_funds: row.realEstateFundsBps,
        international: row.internationalBps,
        crypto: row.cryptoBps
    };
}

export function columnsFromTargets(targets: GroupTargetMap): GroupTargetsColumns {
    return {
        fixedIncomeBps: targets.fixed_income,
        stocksBps: targets.stocks,
        realEstateFundsBps: targets.real_estate_funds,
        internationalBps: targets.international,
        cryptoBps: targets.crypto
    };
}

export function sameGroupTargets(left: GroupTargetMap, right: GroupTargetMap): boolean {
    return INVESTMENT_GROUPS.every((group: InvestmentGroup): boolean => left[group] === right[group]);
}

export function suggestGroupTargetsFromLegacy(classes: readonly LegacyClassTarget[]): GroupTargetItem[] | null {
    const totals: Map<InvestmentGroup, number> = new Map<InvestmentGroup, number>(
        INVESTMENT_GROUPS.map((group: InvestmentGroup): [InvestmentGroup, number] => [group, 0])
    );
    for (const item of classes) {
        if (item.targetBps === 0) {
            continue;
        }
        const group: InvestmentGroup | null = resolveClassGroup(item);
        if (group === null) {
            return null;
        }
        totals.set(group, (totals.get(group) ?? 0) + item.targetBps);
    }
    const targets: GroupTargetMap = mapFromEntries(totals);
    return sumTargets(targets) === GROUP_TARGET_TOTAL_BPS ? toGroupTargetItems(targets) : null;
}
