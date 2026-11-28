import { Insertable, Selectable } from 'kysely';
import { ManualPrices } from '../../../core/database/generated/database.types';

export type ManualPriceRow = Selectable<ManualPrices>;
export type NewManualPriceRow = Insertable<ManualPrices>;

export const MANUAL_PRICE_CURRENCIES = {
    brl: 'BRL',
    usd: 'USD'
} as const;

export type ManualPriceCurrency = (typeof MANUAL_PRICE_CURRENCIES)[keyof typeof MANUAL_PRICE_CURRENCIES];

export const MANUAL_PRICE_STALE_AFTER_DAYS: Readonly<Record<string, number>> = {
    US: 30,
    CRYPTO: 7,
    B3: 30
};

export const MANUAL_PRICE_UNSUPPORTED_MARKETS: ReadonlySet<string> = new Set<string>(['TESOURO', 'CVM']);
export const MANUAL_PRICE_MAX_AGE_DAYS: number = 365;
export const MANUAL_PRICE_PATTERN: RegExp = /^\d{1,16}(\.\d{1,10})?$/;
export const MANUAL_PRICE_SCALE: number = 10;
export const MANUAL_PRICE_LIMIT: number = 1000;

export const MANUAL_PRICE_ACTIONS = {
    saved: 'saved',
    removed: 'removed'
} as const;

export type ManualPriceAction = (typeof MANUAL_PRICE_ACTIONS)[keyof typeof MANUAL_PRICE_ACTIONS];

export interface ManualPrice {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly enteredPrice: string | null;
    readonly enteredCurrency: string | null;
    readonly exchangeRate: string | null;
    readonly exchangeRateDate: string | null;
    readonly updatedAt: Date;
}

export interface StoredManualPrice {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly stale: boolean;
}

export interface ManualPriceWrite {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly enteredPrice: string | null;
    readonly enteredCurrency: string | null;
    readonly exchangeRate: string | null;
    readonly exchangeRateDate: string | null;
    readonly createdBy: string | null;
}

export interface SaveManualPriceInput {
    readonly price: string;
    readonly currency: ManualPriceCurrency;
    readonly priceDate: string;
}

export interface ManualPriceConversion {
    readonly fromPrice: string;
    readonly fromCurrency: string;
    readonly rate: string;
    readonly rateDate: string;
}

export interface ManualPriceView {
    readonly assetId: string;
    readonly price: string;
    readonly currency: string;
    readonly priceDate: string;
    readonly stale: boolean;
    readonly conversion: ManualPriceConversion | null;
    readonly updatedAt: string;
}
