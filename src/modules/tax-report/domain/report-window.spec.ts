import { describe, expect, it } from 'vitest';
import { isWithin, windowOf, yearRangeOf } from './report-window';

describe('report window', () => {
    it('closes a past year at 31/12', () => {
        expect(windowOf(2025, '2026-11-28')).toEqual({ year: 2025, previousDate: '2024-12-31', currentDate: '2025-12-31', partial: false });
    });

    it('ends the current year today, as partial', () => {
        expect(windowOf(2026, '2026-11-28')).toEqual({ year: 2026, previousDate: '2025-12-31', currentDate: '2026-11-28', partial: true });
    });

    it('accepts from the year of the first operation to the current year', () => {
        const range = yearRangeOf('2021-05-03', '2026-11-28');

        expect(range).toEqual({ minYear: 2021, maxYear: 2026 });
        expect([2020, 2021, 2026, 2027].map((year: number): boolean => isWithin(range, year))).toEqual([false, true, true, false]);
    });

    it('accepts only the current year without operations, or with an operation dated in the future', () => {
        expect(yearRangeOf(null, '2026-11-28')).toEqual({ minYear: 2026, maxYear: 2026 });
        expect(yearRangeOf('2027-01-04', '2026-11-28')).toEqual({ minYear: 2026, maxYear: 2026 });
    });
});
