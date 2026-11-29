const MONTHS_PER_YEAR: number = 12;
const MONTH_LENGTH: number = 7;

function indexOf(month: string): number {
    return Number(month.slice(0, 4)) * MONTHS_PER_YEAR + Number(month.slice(5, MONTH_LENGTH)) - 1;
}

function monthAt(index: number): string {
    const year: number = Math.floor(index / MONTHS_PER_YEAR);
    return `${String(year).padStart(4, '0')}-${String((index % MONTHS_PER_YEAR) + 1).padStart(2, '0')}`;
}

export function monthOfDate(date: string): string {
    return date.slice(0, MONTH_LENGTH);
}

export function shiftMonth(month: string, months: number): string {
    return monthAt(indexOf(month) + months);
}

export function monthsFromTo(first: string, last: string): string[] {
    const start: number = indexOf(first);
    return Array.from({ length: Math.max(0, indexOf(last) - start + 1) }, (_unused: unknown, offset: number): string =>
        monthAt(start + offset)
    );
}

export function monthEndOf(month: string): string {
    const index: number = indexOf(month);
    const lastDay: number = new Date(Date.UTC(Math.floor(index / MONTHS_PER_YEAR), (index % MONTHS_PER_YEAR) + 1, 0)).getUTCDate();
    return `${month}-${String(lastDay).padStart(2, '0')}`;
}

export function monthEndsBetween(fromDate: string, toDate: string): string[] {
    return monthsFromTo(monthOfDate(fromDate), monthOfDate(toDate))
        .map(monthEndOf)
        .filter((date: string): boolean => date >= fromDate && date <= toDate);
}
