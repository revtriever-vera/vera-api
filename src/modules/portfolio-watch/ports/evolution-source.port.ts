import { PortfolioSnapshot } from '../../portfolio/services/portfolio-snapshot.service';
import { CashOperationRow, EvolutionTitleRow, RatePair } from '../domain/evolution.types';
import { HistoryOperationRow, HistoryPositionRow } from '../domain/history-inputs';

export type EvolutionOverview = Pick<PortfolioSnapshot, 'baseCurrency' | 'classes' | 'holdings'>;

export interface EvolutionSourceData {
    readonly overview: EvolutionOverview;
    readonly positions: readonly HistoryPositionRow[];
    readonly quantityOperations: readonly HistoryOperationRow[];
    readonly cashOperations: readonly CashOperationRow[];
    readonly titles: readonly EvolutionTitleRow[];
}

export type RateTable = ReadonlyMap<string, string>;

export function rateKeyOf(currency: string, date: string): string {
    return `${currency}|${date}`;
}

export abstract class EvolutionSourcePort {
    public abstract load(): Promise<EvolutionSourceData>;
    public abstract rates(pairs: readonly RatePair[]): Promise<RateTable>;
}
