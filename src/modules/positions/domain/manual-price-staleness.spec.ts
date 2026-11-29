import { describe, expect, it } from 'vitest';
import { isManualPriceStale, manualPriceAgeInDays } from './manual-price-staleness';

describe('manual price staleness', () => {
    it('marks a crypto price stale after 7 days and a US price only after 30', () => {
        expect(isManualPriceStale('2026-11-20', 'CRYPTO', '2026-11-28')).toBe(true);
        expect(isManualPriceStale('2026-11-20', 'US', '2026-11-28')).toBe(false);
        expect(isManualPriceStale('2026-11-21', 'CRYPTO', '2026-11-28')).toBe(false);
        expect(isManualPriceStale('2026-10-29', 'US', '2026-11-28')).toBe(false);
        expect(isManualPriceStale('2026-10-28', 'US', '2026-11-28')).toBe(true);
    });

    it('falls back to 30 days for a market without its own window', () => {
        expect(isManualPriceStale('2026-10-28', 'OTHER', '2026-11-28')).toBe(true);
        expect(isManualPriceStale('2026-10-29', 'OTHER', '2026-11-28')).toBe(false);
    });

    it('counts calendar days between the price date and today', () => {
        expect(manualPriceAgeInDays('2026-11-28', '2026-11-28')).toBe(0);
        expect(manualPriceAgeInDays('2025-11-28', '2026-11-28')).toBe(365);
    });
});
