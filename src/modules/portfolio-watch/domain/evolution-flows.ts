import Decimal from 'decimal.js';
import { currencyExponent, DecimalUtil, mulDecimal, toMinor } from '../../../shared/utils/decimal.util';
import { HistoryOperationRow, HistoryPositionRow } from './history-inputs';
import { backwardQuantity, forwardQuantity } from './history-quantities';
import { QuantityOperation } from './history-rebuild.types';
import { OPERATION_KIND_NAMES } from './monthly-review.types';
import { cashFlowOf, incomeOf, isCashFlow } from './review-flows';
import {
    CashOperationRow,
    ClassResolver,
    DatedLedgerEntry,
    EvolutionFlow,
    EvolutionIncome,
    EvolutionStop,
    EvolutionTitleRow,
    RateLookup,
    RatePair
} from './evolution.types';

const BRL: string = 'BRL';
const ZERO_TOLERANCE: string = '0.0000000001';

export interface PositionFlowSources {
    readonly baseCurrency: string;
    readonly positions: readonly HistoryPositionRow[];
    readonly quantityOperations: readonly HistoryOperationRow[];
    readonly cashOperations: readonly CashOperationRow[];
    readonly currencyByAsset: ReadonlyMap<string, string>;
    readonly resolve: ClassResolver;
}

export function pairKeyOf(assetId: string, holderUserId: string | null): string {
    return `${assetId}|${holderUserId ?? ''}`;
}

function pairsOf(positions: readonly HistoryPositionRow[]): Set<string> {
    return new Set<string>(positions.map((position: HistoryPositionRow): string => pairKeyOf(position.assetId, position.holderUserId)));
}

function nativeCashFlow(operation: CashOperationRow): number {
    return operation.kind === OPERATION_KIND_NAMES.buy
        ? operation.grossMinor + operation.feesMinor
        : -(operation.grossMinor - operation.feesMinor);
}

export function operationCountOf(sources: PositionFlowSources): number {
    const pairs: Set<string> = pairsOf(sources.positions);
    return sources.cashOperations.filter((operation: CashOperationRow): boolean =>
        pairs.has(pairKeyOf(operation.assetId, operation.holderUserId))
    ).length;
}

export function tradeFlowsOf(sources: PositionFlowSources): EvolutionFlow[] {
    const pairs: Set<string> = pairsOf(sources.positions);
    return sources.cashOperations
        .filter(
            (operation: CashOperationRow): boolean =>
                isCashFlow(operation) && pairs.has(pairKeyOf(operation.assetId, operation.holderUserId))
        )
        .map((operation: CashOperationRow): EvolutionFlow => ({
            key: operation.assetId,
            classId: sources.resolve(operation.assetId, null),
            date: operation.tradeDate,
            baseMinor: cashFlowOf(operation, sources.baseCurrency),
            nativeMinor: nativeCashFlow(operation),
            currency: operation.currency
        }));
}

function quantityOperationsByPair(operations: readonly HistoryOperationRow[]): Map<string, QuantityOperation[]> {
    const byPair: Map<string, QuantityOperation[]> = new Map<string, QuantityOperation[]>();
    const counted: HistoryOperationRow[] = operations.filter((row: HistoryOperationRow): boolean => row.countsForQuantity);
    for (const operation of counted) {
        const key: string = pairKeyOf(operation.assetId, operation.holderUserId);
        const list: QuantityOperation[] = byPair.get(key) ?? [];
        list.push({ kind: operation.kind, tradeDate: operation.tradeDate, lineNumber: operation.lineNumber, quantity: operation.quantity });
        byPair.set(key, list);
    }
    return byPair;
}

export function manualQuantityOf(position: HistoryPositionRow, operations: readonly QuantityOperation[]): Decimal {
    const gap: Decimal = backwardQuantity(position.quantity, operations, position.createdOn).sub(
        forwardQuantity(operations, position.createdOn)
    );
    return gap.abs().lt(ZERO_TOLERANCE) ? DecimalUtil.of(0) : gap;
}

function manualFlowOf(position: HistoryPositionRow, gap: Decimal, sources: PositionFlowSources): EvolutionFlow[] {
    const currency: string | undefined = sources.currencyByAsset.get(position.assetId);
    if (gap.isZero() || position.averagePrice === null || currency === undefined) {
        return [];
    }
    const nativeMinor: number = toMinor(mulDecimal(gap.toFixed(), position.averagePrice), currency);
    return [
        {
            key: position.assetId,
            classId: sources.resolve(position.assetId, null),
            date: position.createdOn,
            baseMinor: currency === sources.baseCurrency ? nativeMinor : null,
            nativeMinor,
            currency
        }
    ];
}

export function manualFlowsOf(sources: PositionFlowSources): EvolutionFlow[] {
    const byPair: Map<string, QuantityOperation[]> = quantityOperationsByPair(sources.quantityOperations);
    return sources.positions.flatMap((position: HistoryPositionRow): EvolutionFlow[] => {
        const operations: QuantityOperation[] = byPair.get(pairKeyOf(position.assetId, position.holderUserId)) ?? [];
        return manualFlowOf(position, manualQuantityOf(position, operations), sources);
    });
}

export function titleFlowsOf(titles: readonly EvolutionTitleRow[], baseCurrency: string, resolve: ClassResolver): EvolutionFlow[] {
    return titles.map((title: EvolutionTitleRow): EvolutionFlow => ({
        key: title.titleId,
        classId: resolve(title.titleId, null),
        date: title.appliedAt,
        baseMinor: title.currency === baseCurrency ? title.appliedMinor : null,
        nativeMinor: title.appliedMinor,
        currency: title.currency
    }));
}

export function incomesOf(
    sources: Pick<PositionFlowSources, 'baseCurrency' | 'positions' | 'cashOperations'>,
    ledger: readonly DatedLedgerEntry[]
): EvolutionIncome[] {
    const pairs: Set<string> = pairsOf(sources.positions);
    const assets: Set<string> = new Set<string>(sources.positions.map((position: HistoryPositionRow): string => position.assetId));
    const fromOperations: EvolutionIncome[] = sources.cashOperations.flatMap((operation: CashOperationRow): EvolutionIncome[] => {
        const amount: number | null = operation.kind === OPERATION_KIND_NAMES.income ? incomeOf(operation, sources.baseCurrency) : null;
        const owned: boolean = pairs.has(pairKeyOf(operation.assetId, operation.holderUserId));
        return amount === null || !owned
            ? []
            : [{ key: operation.assetId, date: operation.tradeDate, amountMinor: amount, fromLedger: false }];
    });
    const fromLedger: EvolutionIncome[] = ledger
        .filter((entry: DatedLedgerEntry): boolean => entry.currency === sources.baseCurrency && assets.has(entry.assetId))
        .map((entry: DatedLedgerEntry): EvolutionIncome => ({
            key: entry.assetId,
            date: entry.paymentDate,
            amountMinor: entry.amountMinor,
            fromLedger: true
        }));
    return [...fromOperations, ...fromLedger];
}

function stopIndexOf(dates: readonly string[], date: string): number {
    let low: number = 0;
    let high: number = dates.length;
    while (low < high) {
        const middle: number = Math.floor((low + high) / 2);
        const isBefore: boolean = (dates[middle] ?? '') < date;
        low = isBefore ? middle + 1 : low;
        high = isBefore ? high : middle;
    }
    return low < dates.length ? low : -1;
}

export function byStop<T extends { readonly date: string }>(stops: readonly EvolutionStop[], items: readonly T[]): Map<number, T[]> {
    const dates: string[] = stops.map((stop: EvolutionStop): string => stop.date);
    const grouped: Map<number, T[]> = new Map<number, T[]>();
    for (const item of items) {
        const index: number = stopIndexOf(dates, item.date);
        const group: T[] = grouped.get(index) ?? [];
        group.push(item);
        grouped.set(index, group);
    }
    grouped.delete(-1);
    return grouped;
}

function flowRatePairs(flow: EvolutionFlow, baseCurrency: string, date: string): RatePair[] {
    if (flow.baseMinor !== null) {
        return [];
    }
    return [flow.currency, baseCurrency].flatMap((currency: string): RatePair[] => (currency === BRL ? [] : [{ currency, date }]));
}

export function ratePairsOf(
    stops: readonly EvolutionStop[],
    flowsByStop: ReadonlyMap<number, readonly EvolutionFlow[]>,
    baseCurrency: string
): RatePair[] {
    const all: RatePair[] = [...flowsByStop].flatMap(([index, flows]: [number, readonly EvolutionFlow[]]): RatePair[] => {
        const date: string = stops[index]?.date ?? '';
        return flows.flatMap((flow: EvolutionFlow): RatePair[] => flowRatePairs(flow, baseCurrency, date));
    });
    return [
        ...new Map<string, RatePair>(all.map((pair: RatePair): [string, RatePair] => [`${pair.currency}|${pair.date}`, pair])).values()
    ];
}

function brlPerUnit(currency: string, date: string, rateOf: RateLookup): string | null {
    return currency === BRL ? '1' : rateOf(currency, date);
}

export function convertedMinorOn(nativeMinor: number, currency: string, base: string, date: string, rateOf: RateLookup): number | null {
    if (currency === base) {
        return nativeMinor;
    }
    const nativeRate: string | null = brlPerUnit(currency, date, rateOf);
    const baseRate: string | null = brlPerUnit(base, date, rateOf);
    if (nativeRate === null || baseRate === null) {
        return null;
    }
    const major: Decimal = DecimalUtil.of(nativeMinor)
        .div(DecimalUtil.of(10).pow(currencyExponent(currency)))
        .mul(nativeRate)
        .div(baseRate);
    return toMinor(major.toFixed(), base);
}

export function flowAmountOf(flow: EvolutionFlow, base: string, date: string, rateOf: RateLookup): number | null {
    return flow.baseMinor ?? convertedMinorOn(flow.nativeMinor, flow.currency, base, date, rateOf);
}
