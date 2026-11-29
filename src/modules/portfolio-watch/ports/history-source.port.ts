import { HistoryAssetRow, HistoryOperationRow, HistoryPositionRow, HistoryTitleRow } from '../domain/history-inputs';
import { DatedPrice } from '../domain/history-rebuild.types';

export interface HistorySourceData {
    readonly baseCurrency: string;
    readonly positions: readonly HistoryPositionRow[];
    readonly operations: readonly HistoryOperationRow[];
    readonly assets: ReadonlyMap<string, HistoryAssetRow>;
    readonly titles: readonly HistoryTitleRow[];
    readonly classByPosition: ReadonlyMap<string, string>;
    readonly classByTitle: ReadonlyMap<string, string>;
}

export type DatedPrices = ReadonlyMap<string, ReadonlyMap<string, DatedPrice>>;
export type DatedRates = ReadonlyMap<string, ReadonlyMap<string, string>>;

export abstract class HistorySourcePort {
    public abstract load(lastDate: string): Promise<HistorySourceData>;
    public abstract closes(requests: ReadonlyMap<string, readonly string[]>, now: Date): Promise<DatedPrices>;
    public abstract rates(currencies: readonly string[], dates: readonly string[]): Promise<DatedRates>;
}
