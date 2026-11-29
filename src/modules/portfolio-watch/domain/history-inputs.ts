import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { closingDateOf } from './history-entries';
import { assetQuantityOn, forwardQuantity } from './history-quantities';
import {
    AssetHistory,
    DatedPrice,
    HISTORY_OPERATION_KINDS,
    HISTORY_UNPRICED_MARKETS,
    HistoryPriceBook,
    HolderLine,
    OwnTrade,
    QuantityOperation,
    TitleHistoryInput,
    TitleValuationPoint
} from './history-rebuild.types';

const LAST_DAY: string = '9999-12-31';
const BRL: string = 'BRL';

export interface HistoryPositionRow {
    readonly id: string;
    readonly assetId: string;
    readonly holderUserId: string | null;
    readonly quantity: string;
    readonly averagePrice: string | null;
    readonly createdOn: string;
}

export interface HistoryOperationRow {
    readonly assetId: string;
    readonly holderUserId: string | null;
    readonly kind: string;
    readonly tradeDate: string;
    readonly lineNumber: number;
    readonly quantity: string;
    readonly unitPrice: string;
    readonly countsForQuantity: boolean;
}

export interface HistoryAssetRow {
    readonly id: string;
    readonly currency: string;
    readonly market: string;
}

export interface HistoryTitleRow {
    readonly titleId: string;
    readonly currency: string;
    readonly valuations: readonly (TitleValuationPoint & { readonly date: string })[];
}

export interface PriceSources {
    readonly closes: ReadonlyMap<string, ReadonlyMap<string, DatedPrice>>;
    readonly reports: ReadonlyMap<string, ReadonlyMap<string, DatedPrice>>;
    readonly rates: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

function pairKey(assetId: string, holderUserId: string | null): string {
    return `${assetId}|${holderUserId ?? ''}`;
}

function isTrade(operation: HistoryOperationRow): boolean {
    return operation.kind === HISTORY_OPERATION_KINDS.buy || operation.kind === HISTORY_OPERATION_KINDS.sell;
}

function groupOperations(operations: readonly HistoryOperationRow[]): Map<string, HistoryOperationRow[]> {
    const byPair: Map<string, HistoryOperationRow[]> = new Map<string, HistoryOperationRow[]>();
    for (const operation of operations) {
        const key: string = pairKey(operation.assetId, operation.holderUserId);
        byPair.set(key, [...(byPair.get(key) ?? []), operation]);
    }
    return byPair;
}

function lineOf(position: HistoryPositionRow, operations: readonly HistoryOperationRow[]): HolderLine {
    return {
        quantity: position.quantity,
        createdOn: position.createdOn,
        operations: operations
            .filter((operation: HistoryOperationRow): boolean => operation.countsForQuantity)
            .map((operation: HistoryOperationRow): QuantityOperation => ({
                kind: operation.kind,
                tradeDate: operation.tradeDate,
                lineNumber: operation.lineNumber,
                quantity: operation.quantity
            }))
    };
}

function tradesOf(operations: readonly HistoryOperationRow[]): OwnTrade[] {
    return operations
        .filter((operation: HistoryOperationRow): boolean => isTrade(operation) && !DecimalUtil.of(operation.unitPrice).isZero())
        .map((operation: HistoryOperationRow): OwnTrade => ({ tradeDate: operation.tradeDate, unitPrice: operation.unitPrice }));
}

interface AssetParts {
    readonly positions: HistoryPositionRow[];
    readonly operations: HistoryOperationRow[];
}

function partsByAsset(positions: readonly HistoryPositionRow[], operations: readonly HistoryOperationRow[]): Map<string, AssetParts> {
    const byPair: Map<string, HistoryOperationRow[]> = groupOperations(operations);
    const byAsset: Map<string, AssetParts> = new Map<string, AssetParts>();
    for (const position of positions) {
        const parts: AssetParts = byAsset.get(position.assetId) ?? { positions: [], operations: [] };
        parts.positions.push(position);
        parts.operations.push(...(byPair.get(pairKey(position.assetId, position.holderUserId)) ?? []));
        byAsset.set(position.assetId, parts);
    }
    return byAsset;
}

function classOf(positions: readonly HistoryPositionRow[], classByPosition: ReadonlyMap<string, string>): string | null {
    for (const position of positions) {
        const classId: string | undefined = classByPosition.get(position.id);
        if (classId !== undefined) {
            return classId;
        }
    }
    return null;
}

function averagePriceOf(positions: readonly HistoryPositionRow[]): string | null {
    for (const position of positions) {
        if (position.averagePrice !== null) {
            return position.averagePrice;
        }
    }
    return null;
}

interface AssetContext {
    readonly asset: HistoryAssetRow;
    readonly parts: AssetParts;
    readonly byPair: ReadonlyMap<string, readonly HistoryOperationRow[]>;
    readonly classByPosition: ReadonlyMap<string, string>;
}

function historyOf(context: AssetContext): AssetHistory {
    const { asset, parts, byPair } = context;
    return {
        assetId: asset.id,
        classId: classOf(parts.positions, context.classByPosition),
        currency: asset.currency,
        market: asset.market,
        averagePrice: averagePriceOf(parts.positions),
        lines: parts.positions.map((position: HistoryPositionRow): HolderLine =>
            lineOf(position, byPair.get(pairKey(position.assetId, position.holderUserId)) ?? [])
        ),
        trades: tradesOf(parts.operations)
    };
}

export function assetHistoriesOf(
    positions: readonly HistoryPositionRow[],
    operations: readonly HistoryOperationRow[],
    assets: ReadonlyMap<string, HistoryAssetRow>,
    classByPosition: ReadonlyMap<string, string>
): AssetHistory[] {
    const byPair: Map<string, HistoryOperationRow[]> = groupOperations(operations);
    const histories: AssetHistory[] = [];
    for (const [assetId, parts] of partsByAsset(positions, operations)) {
        const asset: HistoryAssetRow | undefined = assets.get(assetId);
        if (asset !== undefined) {
            histories.push(historyOf({ asset, parts, byPair, classByPosition }));
        }
    }
    return histories;
}

function earliest(dates: readonly string[]): string | null {
    return [...dates].sort((left: string, right: string): number => left.localeCompare(right))[0] ?? null;
}

function lineStart(line: HolderLine): string | null {
    const dates: string[] = line.operations.map((operation: QuantityOperation): string => operation.tradeDate);
    const explained: boolean = forwardQuantity(line.operations, LAST_DAY).eq(DecimalUtil.of(line.quantity));
    return earliest(explained ? dates : [...dates, line.createdOn]);
}

export function firstHistoryDateOf(assets: readonly AssetHistory[], titles: readonly HistoryTitleRow[]): string | null {
    const starts: string[] = [
        ...assets.flatMap((asset: AssetHistory): (string | null)[] => asset.lines.map(lineStart)),
        ...titles.map((title: HistoryTitleRow): string | null => title.valuations[0]?.date ?? null)
    ].filter((date: string | null): date is string => date !== null);
    return earliest(starts);
}

function heldDates(asset: AssetHistory, dates: readonly string[]): string[] {
    return dates.filter((date: string): boolean => !DecimalUtil.of(assetQuantityOn(asset.lines, date).quantity).isZero());
}

export function priceRequestsOf(assets: readonly AssetHistory[], months: readonly string[]): Map<string, string[]> {
    const dates: string[] = months.map(closingDateOf);
    const requests: Map<string, string[]> = new Map<string, string[]>();
    for (const asset of assets) {
        const held: string[] = HISTORY_UNPRICED_MARKETS.has(asset.market) ? [] : heldDates(asset, dates);
        if (held.length > 0) {
            requests.set(asset.assetId, held);
        }
    }
    return requests;
}

export function titleInputsOf(titles: readonly HistoryTitleRow[], classByTitle: ReadonlyMap<string, string>): TitleHistoryInput[] {
    return titles.map((title: HistoryTitleRow): TitleHistoryInput => ({
        titleId: title.titleId,
        classId: classByTitle.get(title.titleId) ?? null,
        currency: title.currency,
        valuations: new Map<string, TitleValuationPoint>(
            title.valuations.map((point): [string, TitleValuationPoint] => [
                point.date,
                { valueMinor: point.valueMinor, estimated: point.estimated }
            ])
        )
    }));
}

export function foreignCurrenciesOf(baseCurrency: string, assets: readonly AssetHistory[], titles: readonly HistoryTitleRow[]): string[] {
    const currencies: Set<string> = new Set<string>([
        ...assets.map((asset: AssetHistory): string => asset.currency),
        ...titles.map((title: HistoryTitleRow): string => title.currency)
    ]);
    const foreign: string[] = [...currencies].filter((currency: string): boolean => currency !== baseCurrency);
    if (foreign.length === 0) {
        return [];
    }
    return [...new Set<string>([...foreign, baseCurrency])].filter((currency: string): boolean => currency !== BRL);
}

export function priceBookOf(sources: PriceSources): HistoryPriceBook {
    return {
        sourceClose: (assetId: string, date: string): DatedPrice | null => sources.closes.get(assetId)?.get(date) ?? null,
        reportPrice: (month: string, assetId: string): DatedPrice | null => sources.reports.get(month)?.get(assetId) ?? null,
        brlPerUnit: (currency: string, date: string): string | null => sources.rates.get(currency)?.get(date) ?? null
    };
}
