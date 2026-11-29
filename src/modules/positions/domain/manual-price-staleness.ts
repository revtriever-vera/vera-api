import { MANUAL_PRICE_STALE_AFTER_DAYS } from './manual-prices.types';

const DAY_MS: number = 86_400_000;
const DEFAULT_STALE_AFTER_DAYS: number = 30;

function dayNumber(isoDate: string): number {
    return Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS);
}

export function manualPriceAgeInDays(priceDate: string, today: string): number {
    return dayNumber(today) - dayNumber(priceDate);
}

export function isManualPriceStale(priceDate: string, market: string, today: string): boolean {
    return manualPriceAgeInDays(priceDate, today) > (MANUAL_PRICE_STALE_AFTER_DAYS[market] ?? DEFAULT_STALE_AFTER_DAYS);
}
