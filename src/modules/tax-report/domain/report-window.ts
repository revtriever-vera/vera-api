import { ReportWindow, YearRange } from './tax-report.types';

function yearOf(date: string): number {
    return Number(date.slice(0, 4));
}

export function yearRangeOf(firstTradeDate: string | null, today: string): YearRange {
    const maxYear: number = yearOf(today);
    return { minYear: firstTradeDate === null ? maxYear : Math.min(yearOf(firstTradeDate), maxYear), maxYear };
}

export function isWithin(range: YearRange, year: number): boolean {
    return year >= range.minYear && year <= range.maxYear;
}

export function windowOf(year: number, today: string): ReportWindow {
    const partial: boolean = year === yearOf(today);
    return {
        year,
        previousDate: `${String(year - 1)}-12-31`,
        currentDate: partial ? today : `${String(year)}-12-31`,
        partial
    };
}
