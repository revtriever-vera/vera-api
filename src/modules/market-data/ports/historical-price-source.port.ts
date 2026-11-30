import { CloseOutcome, HistoryPeriod, QuoteGroup } from '../domain/market-data.types';
import { ProviderAsset } from './quote-provider.port';

export interface HistoricalClose {
    readonly assetId: string;
    readonly date: string;
    readonly price: string;
    readonly adjustedPrice: string | null;
    readonly currency: string;
    readonly priceDate: string;
    readonly source: string;
}

export interface CloseResult {
    readonly assetId: string;
    readonly date: string;
    readonly outcome: CloseOutcome;
    readonly close: HistoricalClose | null;
}

export interface HistoryRequest {
    readonly assets: readonly ProviderAsset[];
    readonly dates: readonly string[];
    readonly period: HistoryPeriod;
    readonly now: Date;
    readonly budgetShare: number;
}

export abstract class HistoricalPriceSourcePort {
    public abstract readonly group: QuoteGroup;
    public abstract available(): boolean;
    public abstract results(request: HistoryRequest): Promise<CloseResult[]>;
}

export const HISTORICAL_PRICE_SOURCES: unique symbol = Symbol('HISTORICAL_PRICE_SOURCES');
