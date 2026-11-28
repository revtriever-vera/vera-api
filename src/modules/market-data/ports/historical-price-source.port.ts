import { QuoteGroup } from '../domain/market-data.types';
import { ProviderAsset } from './quote-provider.port';

export interface HistoricalClose {
    readonly assetId: string;
    readonly date: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly source: string;
}

export abstract class HistoricalPriceSourcePort {
    public abstract readonly group: QuoteGroup;
    public abstract closes(assets: readonly ProviderAsset[], dates: readonly string[], now: Date): Promise<HistoricalClose[]>;
}

export const HISTORICAL_PRICE_SOURCES: unique symbol = Symbol('HISTORICAL_PRICE_SOURCES');
