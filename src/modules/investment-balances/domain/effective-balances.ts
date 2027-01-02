import { HoldingTarget, sameHoldingSnapshot } from '../../portfolio/services/holding-groups.service';
import { InvestmentBalance } from '../validation/investment-balances.schemas';
import { BalanceGroup, BalanceRecord } from './investment-balances.types';

export interface ResolvedBalance {
    readonly balance: InvestmentBalance;
    readonly target: HoldingTarget | null;
}

function targetKeyOf(kind: string, id: string): string {
    return `${kind}:${id}`;
}

function groupTotalsOf(records: readonly BalanceRecord[]): ReadonlySet<BalanceGroup> {
    const groups: Set<BalanceGroup> = new Set<BalanceGroup>();
    for (const record of records) {
        if (record.balance.isGroupTotal) {
            groups.add(record.balance.group);
        }
    }
    return groups;
}

function targetsByKeyOf(targets: readonly HoldingTarget[]): ReadonlyMap<string, HoldingTarget> {
    return new Map<string, HoldingTarget>(
        targets.map((target: HoldingTarget): [string, HoldingTarget] => [targetKeyOf(target.kind, target.id), target])
    );
}

export function resolveEffectiveBalances(records: readonly BalanceRecord[], targets: readonly HoldingTarget[]): ResolvedBalance[] {
    const totals: ReadonlySet<BalanceGroup> = groupTotalsOf(records);
    const targetsByKey: ReadonlyMap<string, HoldingTarget> = targetsByKeyOf(targets);
    const resolved: ResolvedBalance[] = [];
    for (const record of records) {
        const { balance, snapshot } = record;
        if (balance.replaces === null) {
            resolved.push({ balance, target: null });
            continue;
        }
        const target: HoldingTarget | undefined = targetsByKey.get(targetKeyOf(balance.replaces.kind, balance.replaces.id));
        if (target === undefined || !sameHoldingSnapshot(snapshot, target.snapshot) || totals.has(target.group)) {
            continue;
        }
        resolved.push({ balance: { ...balance, group: target.group }, target });
    }
    return resolved;
}
