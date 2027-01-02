import { InvestmentBalance, ReplacedGroupItem } from '../validation/investment-balances.schemas';
import { ReplacedKind } from './investment-balances.types';

export interface ReplacedHoldingInput {
    readonly kind: ReplacedKind;
    readonly id: string;
    readonly name: string;
    readonly symbol: string | null;
    readonly valueMinor: number;
    readonly valueDate: string | null;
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
        replaces: balance.replaces
    };
}

function holdingToReplaced(holding: ReplacedHoldingInput): ReplacedGroupItem {
    return {
        kind: holding.kind,
        id: holding.id,
        name: holding.name,
        symbol: holding.symbol,
        valueMinor: holding.valueMinor,
        valueDate: holding.valueDate,
        replaces: null
    };
}

function indexHoldings(holdings: readonly ReplacedHoldingInput[]): ReadonlyMap<string, ReplacedHoldingInput> {
    return new Map<string, ReplacedHoldingInput>(
        holdings.map((holding: ReplacedHoldingInput): [string, ReplacedHoldingInput] => [holdingKeyOf(holding.kind, holding.id), holding])
    );
}

function activeBalancesOf(
    replacedBalances: readonly InvestmentBalance[],
    holdingsByKey: ReadonlyMap<string, ReplacedHoldingInput>
): ReplacedGroupItem[] {
    const items: ReplacedGroupItem[] = [];
    for (const balance of replacedBalances) {
        if (balance.replaces === null) {
            items.push(balanceToReplaced(balance, null));
            continue;
        }
        const matched: ReplacedHoldingInput | undefined = holdingsByKey.get(holdingKeyOf(balance.replaces.kind, balance.replaces.id));
        if (matched !== undefined) {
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

export function replacedGroupItemsOf(
    replacedBalances: readonly InvestmentBalance[],
    holdingsInGroup: readonly ReplacedHoldingInput[]
): ReplacedGroupItem[] {
    const holdingsByKey: ReadonlyMap<string, ReplacedHoldingInput> = indexHoldings(holdingsInGroup);
    const fromBalances: ReplacedGroupItem[] = activeBalancesOf(replacedBalances, holdingsByKey);
    const overridden: ReadonlySet<string> = overriddenKeysOf(fromBalances);
    const fromHoldings: ReplacedGroupItem[] = holdingsInGroup
        .filter((holding: ReplacedHoldingInput): boolean => !overridden.has(holdingKeyOf(holding.kind, holding.id)))
        .map((holding: ReplacedHoldingInput): ReplacedGroupItem => holdingToReplaced(holding));
    return [...fromBalances, ...fromHoldings].sort(
        (left: ReplacedGroupItem, right: ReplacedGroupItem): number => right.valueMinor - left.valueMinor || left.id.localeCompare(right.id)
    );
}
