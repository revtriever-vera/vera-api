import { HoldingSnapshot, sameHoldingSnapshot } from '../../portfolio/services/holding-groups.service';
import { InvestmentBalance, ReplacedGroupItem } from '../validation/investment-balances.schemas';
import { BalanceRecord, ReplacedKind } from './investment-balances.types';

export interface ReplacedHoldingInput {
    readonly kind: ReplacedKind;
    readonly id: string;
    readonly name: string;
    readonly symbol: string | null;
    readonly valueMinor: number;
    readonly valueDate: string | null;
    readonly missingQuote: boolean;
    readonly missingRate: boolean;
    readonly snapshot: HoldingSnapshot;
}

function holdingKeyOf(kind: string, id: string): string {
    return `${kind}:${id}`;
}

function balanceToReplaced(balance: InvestmentBalance, matched: ReplacedHoldingInput | null): ReplacedGroupItem {
    return {
        kind: 'balance',
        id: balance.id,
        name: balance.name ?? matched?.name ?? null,
        symbol: matched?.symbol ?? null,
        valueMinor: balance.valueMinor,
        valueDate: balance.valueDate,
        missingQuote: false,
        missingRate: false,
        replaces: balance.replaces
    };
}

function holdingToReplaced(holding: ReplacedHoldingInput): ReplacedGroupItem {
    const missing: boolean = holding.missingQuote || holding.missingRate;
    return {
        kind: holding.kind,
        id: holding.id,
        name: holding.name,
        symbol: holding.symbol,
        valueMinor: missing ? null : holding.valueMinor,
        valueDate: holding.valueDate,
        missingQuote: holding.missingQuote,
        missingRate: holding.missingRate,
        replaces: null
    };
}

function indexHoldings(holdings: readonly ReplacedHoldingInput[]): ReadonlyMap<string, ReplacedHoldingInput> {
    return new Map<string, ReplacedHoldingInput>(
        holdings.map((holding: ReplacedHoldingInput): [string, ReplacedHoldingInput] => [holdingKeyOf(holding.kind, holding.id), holding])
    );
}

function activeBalancesOf(
    replacedRecords: readonly BalanceRecord[],
    holdingsByKey: ReadonlyMap<string, ReplacedHoldingInput>
): ReplacedGroupItem[] {
    const items: ReplacedGroupItem[] = [];
    for (const record of replacedRecords) {
        const { balance, snapshot } = record;
        if (balance.replaces === null) {
            items.push(balanceToReplaced(balance, null));
            continue;
        }
        const matched: ReplacedHoldingInput | undefined = holdingsByKey.get(holdingKeyOf(balance.replaces.kind, balance.replaces.id));
        if (matched !== undefined && sameHoldingSnapshot(snapshot, matched.snapshot)) {
            items.push(balanceToReplaced(balance, matched));
        }
    }
    return items;
}

function overriddenKeysOf(items: readonly ReplacedGroupItem[]): ReadonlySet<string> {
    const keys: Set<string> = new Set<string>();
    for (const item of items) {
        if (item.replaces !== null) {
            keys.add(holdingKeyOf(item.replaces.kind, item.replaces.id));
        }
    }
    return keys;
}

function sortKeyOf(item: ReplacedGroupItem): number {
    return item.valueMinor ?? -1;
}

export function replacedGroupItemsOf(
    replacedRecords: readonly BalanceRecord[],
    holdingsInGroup: readonly ReplacedHoldingInput[]
): ReplacedGroupItem[] {
    const holdingsByKey: ReadonlyMap<string, ReplacedHoldingInput> = indexHoldings(holdingsInGroup);
    const fromBalances: ReplacedGroupItem[] = activeBalancesOf(replacedRecords, holdingsByKey);
    const overridden: ReadonlySet<string> = overriddenKeysOf(fromBalances);
    const fromHoldings: ReplacedGroupItem[] = holdingsInGroup
        .filter((holding: ReplacedHoldingInput): boolean => !overridden.has(holdingKeyOf(holding.kind, holding.id)))
        .map((holding: ReplacedHoldingInput): ReplacedGroupItem => holdingToReplaced(holding));
    return [...fromBalances, ...fromHoldings].sort(
        (left: ReplacedGroupItem, right: ReplacedGroupItem): number => sortKeyOf(right) - sortKeyOf(left) || left.id.localeCompare(right.id)
    );
}
