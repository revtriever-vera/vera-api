import { addDays, dayNumber, isValidDate } from './calendar';

export const MANUAL_EXPENSE_MAX_MINOR: number = 100_000_000;
export const MANUAL_EXPENSE_MAX_AGE_DAYS: number = 90;
export const MANUAL_EXPENSE_DESCRIPTION_MAX: number = 60;

const MINOR_PER_MAJOR: number = 100;

export type ManualExpenseRefusal =
    | { readonly status: 'invalid_amount'; readonly reason: 'not_positive' | 'too_large' }
    | { readonly status: 'invalid_date'; readonly reason: 'malformed' | 'future' | 'too_old' };

export type ManualExpenseCheck =
    | { readonly ok: true; readonly amountMinor: number; readonly date: string }
    | { readonly ok: false; readonly refusal: ManualExpenseRefusal };

export function amountMinorOf(amount: number): number {
    return Math.round(amount * MINOR_PER_MAJOR);
}

function refusedDate(date: string, today: string): ManualExpenseRefusal | null {
    if (!isValidDate(date)) {
        return { status: 'invalid_date', reason: 'malformed' };
    }
    if (dayNumber(date) > dayNumber(today)) {
        return { status: 'invalid_date', reason: 'future' };
    }
    return dayNumber(date) < dayNumber(addDays(today, -MANUAL_EXPENSE_MAX_AGE_DAYS)) ? { status: 'invalid_date', reason: 'too_old' } : null;
}

function refusedAmount(amountMinor: number): ManualExpenseRefusal | null {
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
        return { status: 'invalid_amount', reason: 'not_positive' };
    }
    return amountMinor > MANUAL_EXPENSE_MAX_MINOR ? { status: 'invalid_amount', reason: 'too_large' } : null;
}

export function checkManualExpense(amount: number, date: string | undefined, today: string): ManualExpenseCheck {
    return checkManualExpenseMinor(amountMinorOf(amount), date, today);
}

export function checkManualExpenseMinor(amountMinor: number, date: string | undefined, today: string): ManualExpenseCheck {
    const day: string = date ?? today;
    const refusal: ManualExpenseRefusal | null = refusedAmount(amountMinor) ?? refusedDate(day, today);
    return refusal === null ? { ok: true, amountMinor, date: day } : { ok: false, refusal };
}

export function displayDescription(text: string): string {
    const trimmed: string = text.trim().replace(/\s+/g, ' ').slice(0, MANUAL_EXPENSE_DESCRIPTION_MAX);
    return trimmed.charAt(0).toLocaleUpperCase('pt-BR') + trimmed.slice(1);
}

export function manualExternalIdOf(proposalId: string): string {
    return `manual:${proposalId}`;
}
