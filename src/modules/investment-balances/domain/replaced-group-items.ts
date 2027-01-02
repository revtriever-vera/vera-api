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

function balanceToReplaced(balance: InvestmentBalance, holdingsByKey: ReadonlyMap<string, ReplacedHoldingInput>): ReplacedGroupItem {
    const matched: ReplacedHoldingInput | undefined =
        balance.replaces === null ? undefined : holdingsByKey.get(holdingKeyOf(balance.replaces.kind, balance.replaces.id));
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

function overriddenKeysOf(balances: readonly InvestmentBalance[]): ReadonlySet<string> {
    const keys: Set<string> = new Set<string>();
    for (const balance of balances) {
        if (balance.replaces !== null) {
            keys.add(holdingKeyOf(balance.replaces.kind, balance.replaces.id));
        }
    }
    return keys;
}

export function replacedGroupItemsOf(
    replacedBalances: readonly InvestmentBalance[],
    holdingsInGroup: readonly ReplacedHoldingInput[]
): ReplacedGroupItem[] {
    const holdingsByKey: ReadonlyMap<string, ReplacedHoldingInput> = new Map<string, ReplacedHoldingInput>(
        holdingsInGroup.map((holding: ReplacedHoldingInput): [string, ReplacedHoldingInput] => [
            holdingKeyOf(holding.kind, holding.id),
            holding
        ])
    );
    const overridden: ReadonlySet<string> = overriddenKeysOf(replacedBalances);
    const fromBalances: ReplacedGroupItem[] = replacedBalances.map(
        (balance: InvestmentBalance): ReplacedGroupItem => balanceToReplaced(balance, holdingsByKey)
    );
    const fromHoldings: ReplacedGroupItem[] = holdingsInGroup
        .filter((holding: ReplacedHoldingInput): boolean => !overridden.has(holdingKeyOf(holding.kind, holding.id)))
        .map((holding: ReplacedHoldingInput): ReplacedGroupItem => holdingToReplaced(holding));
    return [...fromBalances, ...fromHoldings].sort(
        (left: ReplacedGroupItem, right: ReplacedGroupItem): number => right.valueMinor - left.valueMinor || left.id.localeCompare(right.id)
    );
}
