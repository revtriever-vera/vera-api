import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveManualPriceSchema } from './manual-prices.schemas';

describe('saveManualPriceSchema', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-28T15:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('accepts a positive price dated today or up to 365 days back', () => {
        expect(saveManualPriceSchema.safeParse({ price: '230.10', currency: 'USD', priceDate: '2026-11-28' }).success).toBe(true);
        expect(saveManualPriceSchema.safeParse({ price: '1250', currency: 'BRL', priceDate: '2025-11-28' }).success).toBe(true);
    });

    it('refuses a future date, a date older than 365 days and a date that does not exist', () => {
        expect(saveManualPriceSchema.safeParse({ price: '1', currency: 'USD', priceDate: '2026-11-29' }).success).toBe(false);
        expect(saveManualPriceSchema.safeParse({ price: '1', currency: 'USD', priceDate: '2025-11-27' }).success).toBe(false);
        expect(saveManualPriceSchema.safeParse({ price: '1', currency: 'USD', priceDate: '2026-02-30' }).success).toBe(false);
    });

    it('refuses a zero, negative or exponent price, another currency and unknown fields', () => {
        expect(saveManualPriceSchema.safeParse({ price: '0', currency: 'USD', priceDate: '2026-11-28' }).success).toBe(false);
        expect(saveManualPriceSchema.safeParse({ price: '-1', currency: 'USD', priceDate: '2026-11-28' }).success).toBe(false);
        expect(saveManualPriceSchema.safeParse({ price: '1e3', currency: 'USD', priceDate: '2026-11-28' }).success).toBe(false);
        expect(saveManualPriceSchema.safeParse({ price: '1', currency: 'EUR', priceDate: '2026-11-28' }).success).toBe(false);
        expect(saveManualPriceSchema.safeParse({ price: '1', currency: 'USD', priceDate: '2026-11-28', source: 'x' }).success).toBe(false);
    });
});
