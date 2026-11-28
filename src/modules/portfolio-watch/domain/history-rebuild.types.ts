import { Selectable } from 'kysely';
import { PortfolioHistoryRebuilds } from '../../../core/database/generated/database.types';

export type HistoryRebuildRow = Selectable<PortfolioHistoryRebuilds>;

export const HISTORY_REBUILD_STATUSES = { queued: 'queued', running: 'running', ready: 'ready', failed: 'failed' } as const;
export type HistoryRebuildStatus = (typeof HISTORY_REBUILD_STATUSES)[keyof typeof HISTORY_REBUILD_STATUSES];

export const HISTORY_REBUILD_IDLE = 'idle' as const;
export type HistoryRebuildState = HistoryRebuildStatus | typeof HISTORY_REBUILD_IDLE;

export interface HistoryRebuildView {
    readonly status: HistoryRebuildState;
    readonly building: boolean;
    readonly requestedAt: string | null;
    readonly finishedAt: string | null;
    readonly monthsWritten: number;
}

export const HISTORY_OPERATION_KINDS = {
    buy: 'buy',
    sell: 'sell',
    split: 'split',
    reverseSplit: 'reverse_split',
    bonus: 'bonus'
} as const;

export const HISTORY_REBUILD_DEBOUNCE_MS: number = 15_000;

export const HISTORY_UNPRICED_MARKETS: ReadonlySet<string> = new Set<string>(['US', 'CRYPTO']);

export interface QuantityOperation {
    readonly kind: string;
    readonly tradeDate: string;
    readonly lineNumber: number;
    readonly quantity: string;
}

export interface HolderLine {
    readonly quantity: string;
    readonly createdOn: string;
    readonly operations: readonly QuantityOperation[];
}

export interface DatedQuantity {
    readonly quantity: string;
    readonly notClosing: boolean;
}

export interface OwnTrade {
    readonly tradeDate: string;
    readonly unitPrice: string;
}

export interface AssetHistory {
    readonly assetId: string;
    readonly classId: string | null;
    readonly currency: string;
    readonly market: string;
    readonly averagePrice: string | null;
    readonly lines: readonly HolderLine[];
    readonly trades: readonly OwnTrade[];
}

export interface TitleValuationPoint {
    readonly valueMinor: number;
    readonly estimated: boolean;
}

export interface TitleHistoryInput {
    readonly titleId: string;
    readonly classId: string | null;
    readonly currency: string;
    readonly valuations: ReadonlyMap<string, TitleValuationPoint>;
}

export interface DatedPrice {
    readonly price: string;
    readonly priceDate: string;
}

export interface HistoryPriceBook {
    readonly sourceClose: (assetId: string, date: string) => DatedPrice | null;
    readonly reportPrice: (month: string, assetId: string) => DatedPrice | null;
    readonly brlPerUnit: (currency: string, date: string) => string | null;
}

export interface HistoryInput {
    readonly months: readonly string[];
    readonly baseCurrency: string;
    readonly assets: readonly AssetHistory[];
    readonly titles: readonly TitleHistoryInput[];
    readonly prices: HistoryPriceBook;
}
