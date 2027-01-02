import { BalanceGroup, BalanceRecord, InvestmentBalance } from '../../investment-balances/services/investment-balances.service';
import { BRL_CURRENCY, GroupedHolding, INVESTMENT_GROUPS, sameHoldingSnapshot } from '../../portfolio/services/holding-groups.service';
import { sharesBpsOf } from '../../portfolio/services/portfolio-snapshot.service';
import {
    ReplacedByReason,
    UnifiedGroupSummary,
    UnifiedPortfolio,
    UnifiedPortfolioInput,
    UnifiedPortfolioItem,
    UnifiedPortfolioQuality,
    UnifiedReplacedItem
} from './unified-portfolio.types';

interface GroupBuckets {
    readonly items: Map<BalanceGroup, UnifiedPortfolioItem[]>;
    readonly replaced: Map<BalanceGroup, UnifiedReplacedItem[]>;
    readonly groupTotals: ReadonlyMap<BalanceGroup, InvestmentBalance>;
}

const BALANCE_ZERO_HOLDING_FIELDS: Pick<
    UnifiedPortfolioItem,
    'quantity' | 'unitPrice' | 'priceCurrency' | 'missingQuote' | 'stale' | 'missingRate' | 'estimated' | 'matured' | 'indexDataMissing'
> = {
    quantity: null,
    unitPrice: null,
    priceCurrency: null,
    missingQuote: false,
    stale: false,
    missingRate: false,
    estimated: false,
    matured: false,
    indexDataMissing: false
};

function holdingKeyOf(kind: string, id: string): string {
    return `${kind}:${id}`;
}

function emptyMap<T>(): Map<BalanceGroup, T[]> {
    return new Map<BalanceGroup, T[]>(INVESTMENT_GROUPS.map((group: BalanceGroup): [BalanceGroup, T[]] => [group, []]));
}

function effectiveTargetOf(
    record: BalanceRecord,
    holdingsByKey: ReadonlyMap<string, GroupedHolding>,
    groupTotals: ReadonlyMap<BalanceGroup, InvestmentBalance>
): GroupedHolding | null {
    const { balance, snapshot } = record;
    if (balance.replaces === null) {
        return null;
    }
    const holding: GroupedHolding | undefined = holdingsByKey.get(holdingKeyOf(balance.replaces.kind, balance.replaces.id));
    if (holding === undefined || !sameHoldingSnapshot(snapshot, holding.snapshot) || groupTotals.has(holding.group)) {
        return null;
    }
    return holding;
}

function indexReplacements(
    balances: readonly BalanceRecord[],
    holdingsByKey: ReadonlyMap<string, GroupedHolding>,
    groupTotals: ReadonlyMap<BalanceGroup, InvestmentBalance>
): ReadonlyMap<string, InvestmentBalance> {
    const map: Map<string, InvestmentBalance> = new Map<string, InvestmentBalance>();
    for (const record of balances) {
        const target: GroupedHolding | null = effectiveTargetOf(record, holdingsByKey, groupTotals);
        if (target !== null) {
            map.set(holdingKeyOf(target.kind, target.id), record.balance);
        }
    }
    return map;
}

function indexGroupTotals(balances: readonly BalanceRecord[]): ReadonlyMap<BalanceGroup, InvestmentBalance> {
    const map: Map<BalanceGroup, InvestmentBalance> = new Map<BalanceGroup, InvestmentBalance>();
    for (const record of balances) {
        if (record.balance.isGroupTotal) {
            map.set(record.balance.group, record.balance);
        }
    }
    return map;
}

function holdingToItem(holding: GroupedHolding): UnifiedPortfolioItem {
    const { snapshot: _snapshot, ...fields }: GroupedHolding = holding;
    return {
        ...fields,
        balanceSource: null,
        isGroupTotal: false,
        uncertain: false,
        replaces: null
    };
}

type BalanceIdentity = Pick<
    UnifiedPortfolioItem,
    'kind' | 'id' | 'group' | 'name' | 'symbol' | 'bank' | 'product' | 'assetId' | 'classId' | 'market'
>;

type ReplacedRefs = Pick<UnifiedPortfolioItem, 'symbol' | 'assetId' | 'classId' | 'market'>;
type BalanceLabels = Pick<UnifiedPortfolioItem, 'name' | 'bank' | 'product'>;

const NO_REPLACED_REFS: ReplacedRefs = {
    symbol: null,
    assetId: null,
    classId: null,
    market: null
};

function replacedRefsOf(replaced: GroupedHolding | null): ReplacedRefs {
    if (replaced === null) {
        return NO_REPLACED_REFS;
    }
    return {
        symbol: replaced.symbol,
        assetId: replaced.assetId,
        classId: replaced.classId,
        market: replaced.market
    };
}

function balanceLabelsOf(balance: InvestmentBalance, replaced: GroupedHolding | null): BalanceLabels {
    if (replaced === null) {
        return { name: balance.name, bank: balance.bank, product: balance.product };
    }
    return {
        name: balance.name ?? replaced.name,
        bank: balance.bank ?? replaced.bank,
        product: balance.product ?? replaced.product
    };
}

function balanceIdentityOf(balance: InvestmentBalance, replaced: GroupedHolding | null): BalanceIdentity {
    return {
        kind: 'balance',
        id: balance.id,
        group: replaced?.group ?? balance.group,
        ...balanceLabelsOf(balance, replaced),
        ...replacedRefsOf(replaced)
    };
}

function balanceToItem(balance: InvestmentBalance, replaced: GroupedHolding | null): UnifiedPortfolioItem {
    return {
        ...BALANCE_ZERO_HOLDING_FIELDS,
        ...balanceIdentityOf(balance, replaced),
        nativeValueMinor: balance.valueMinor,
        nativeCurrency: BRL_CURRENCY,
        valueMinor: balance.valueMinor,
        valueDate: balance.valueDate,
        valueSource: 'balance',
        balanceSource: balance.source,
        isGroupTotal: balance.isGroupTotal,
        uncertain: balance.uncertain,
        replaces: balance.replaces
    };
}

function toReplacedItem(holding: GroupedHolding, replacedBy: ReplacedByReason, balanceId: string): UnifiedReplacedItem {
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
        replacedBy,
        replacedByBalanceId: balanceId
    };
}

function placeHoldings(
    holdings: readonly GroupedHolding[],
    replacements: ReadonlyMap<string, InvestmentBalance>,
    buckets: GroupBuckets
): void {
    for (const holding of holdings) {
        const override: InvestmentBalance | undefined = replacements.get(holdingKeyOf(holding.kind, holding.id));
        if (override !== undefined) {
            buckets.replaced.get(holding.group)?.push(toReplacedItem(holding, 'item_balance', override.id));
            continue;
        }
        const total: InvestmentBalance | undefined = buckets.groupTotals.get(holding.group);
        if (total !== undefined) {
            buckets.replaced.get(holding.group)?.push(toReplacedItem(holding, 'group_total', total.id));
            continue;
        }
        buckets.items.get(holding.group)?.push(holdingToItem(holding));
    }
}

function placeBalances(
    balances: readonly BalanceRecord[],
    holdingsByKey: ReadonlyMap<string, GroupedHolding>,
    buckets: GroupBuckets
): void {
    for (const record of balances) {
        if (record.balance.replaces === null) {
            buckets.items.get(record.balance.group)?.push(balanceToItem(record.balance, null));
            continue;
        }
        const replaced: GroupedHolding | null = effectiveTargetOf(record, holdingsByKey, buckets.groupTotals);
        if (replaced === null) {
            continue;
        }
        buckets.items.get(replaced.group)?.push(balanceToItem(record.balance, replaced));
    }
}

function sortByValue<T extends { readonly valueMinor: number | null; readonly id: string }>(entries: readonly T[]): T[] {
    return [...entries].sort(
        (left: T, right: T): number => (right.valueMinor ?? -1) - (left.valueMinor ?? -1) || left.id.localeCompare(right.id)
    );
}

function sumValues(entries: readonly { readonly valueMinor: number }[]): number {
    return entries.reduce((total: number, entry: { readonly valueMinor: number }): number => total + entry.valueMinor, 0);
}

function qualityOf(items: readonly UnifiedPortfolioItem[]): UnifiedPortfolioQuality {
    const count = (predicate: (item: UnifiedPortfolioItem) => boolean): number => items.filter(predicate).length;
    return {
        missingQuotes: count((item: UnifiedPortfolioItem): boolean => item.missingQuote),
        staleQuotes: count((item: UnifiedPortfolioItem): boolean => item.stale),
        missingRates: count((item: UnifiedPortfolioItem): boolean => item.missingRate),
        estimatedFixedIncome: count((item: UnifiedPortfolioItem): boolean => item.estimated),
        indexDataMissing: count((item: UnifiedPortfolioItem): boolean => item.indexDataMissing),
        uncertainBalances: count((item: UnifiedPortfolioItem): boolean => item.uncertain)
    };
}

function summarizeGroups(buckets: GroupBuckets): { readonly groups: UnifiedGroupSummary[]; readonly totalMinor: number } {
    const rawValues: number[] = INVESTMENT_GROUPS.map((group: BalanceGroup): number => sumValues(buckets.items.get(group) ?? []));
    const totalMinor: number = rawValues.reduce((sum: number, value: number): number => sum + value, 0);
    const shares: number[] = sharesBpsOf(rawValues, totalMinor);
    const groups: UnifiedGroupSummary[] = INVESTMENT_GROUPS.map((group: BalanceGroup, index: number): UnifiedGroupSummary => ({
        group,
        valueMinor: rawValues[index] ?? 0,
        shareBps: shares[index] ?? 0,
        hasGroupTotal: buckets.groupTotals.has(group),
        items: sortByValue(buckets.items.get(group) ?? []),
        replacedItems: sortByValue(buckets.replaced.get(group) ?? [])
    }));
    return { groups, totalMinor };
}

function createBuckets(balances: readonly BalanceRecord[]): GroupBuckets {
    return {
        items: emptyMap<UnifiedPortfolioItem>(),
        replaced: emptyMap<UnifiedReplacedItem>(),
        groupTotals: indexGroupTotals(balances)
    };
}

function indexHoldings(holdings: readonly GroupedHolding[]): ReadonlyMap<string, GroupedHolding> {
    return new Map<string, GroupedHolding>(
        holdings.map((holding: GroupedHolding): [string, GroupedHolding] => [holdingKeyOf(holding.kind, holding.id), holding])
    );
}

function allCountedItems(groups: readonly UnifiedGroupSummary[]): UnifiedPortfolioItem[] {
    return groups.flatMap((group: UnifiedGroupSummary): UnifiedPortfolioItem[] => group.items);
}

export function buildUnifiedPortfolio(input: UnifiedPortfolioInput): UnifiedPortfolio {
    const holdingsByKey: ReadonlyMap<string, GroupedHolding> = indexHoldings(input.holdings);
    const buckets: GroupBuckets = createBuckets(input.balances);
    placeHoldings(input.holdings, indexReplacements(input.balances, holdingsByKey, buckets.groupTotals), buckets);
    placeBalances(input.balances, holdingsByKey, buckets);
    const summary: { readonly groups: UnifiedGroupSummary[]; readonly totalMinor: number } = summarizeGroups(buckets);
    const counted: UnifiedPortfolioItem[] = allCountedItems(summary.groups);
    return {
        currency: BRL_CURRENCY,
        asOf: input.asOf,
        empty: counted.length === 0,
        totalMinor: summary.totalMinor,
        usdRate: input.usdRate,
        groups: summary.groups,
        quality: qualityOf(counted)
    };
}
