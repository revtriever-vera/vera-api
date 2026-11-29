import type { SummaryLine } from '../../notices/services/weekly-summary-source.port';
import { AppLocale } from '../../../shared/i18n/locale';
import type { ChangeItem } from './portfolio-changes.types';

const AGENDA_PATH: string = '/portfolio/agenda';
const CONTRIBUTION_PATH: string = '/portfolio/contribution';
const CHANGES_PATH: string = '/portfolio/changes';
const NO_BREAK_SPACE: string = String.fromCodePoint(0xa0);
const NARROW_NO_BREAK_SPACE: string = String.fromCodePoint(0x202f);
const DECIMAL_BASE: number = 10;

export type AmountsByCurrency = ReadonlyMap<string, number>;

export interface MaturityGlance {
    readonly name: string;
    readonly date: string;
    readonly amountMinor: number | null;
    readonly currency: string;
    readonly others: number;
}

export interface ChangeGlance {
    readonly symbol: string;
    readonly title: string;
}

interface LocaleCopy {
    readonly income: (received: string | null, expected: string | null) => string;
    readonly maturity: (name: string, date: string, amount: string | null, others: number) => string;
    readonly contribution: (month: string) => string;
    readonly changes: (items: string) => string;
    readonly and: string;
}

function withoutTrailingStops(text: string): string {
    let trimmed: string = text.trimEnd();
    while (trimmed.endsWith('.')) {
        trimmed = trimmed.slice(0, -1).trimEnd();
    }
    return trimmed;
}

function optional(value: string | null, before: string, after: string = ''): string {
    return value === null ? '' : before + value + after;
}

function plain(text: string): string {
    return text.replaceAll(NO_BREAK_SPACE, ' ').replaceAll(NARROW_NO_BREAK_SPACE, ' ');
}

function incomePt(received: string | null, expected: string | null): string {
    const parts: string[] = [];
    if (received !== null) {
        parts.push(`${received} recebidos na semana passada.`);
    }
    if (expected !== null) {
        parts.push(received === null ? `nesta semana, cerca de ${expected}.` : `Nesta semana, cerca de ${expected}.`);
    }
    return `Proventos: ${parts.join(' ')}`;
}

function incomeEn(received: string | null, expected: string | null): string {
    const parts: string[] = [];
    if (received !== null) {
        parts.push(`${received} received last week.`);
    }
    if (expected !== null) {
        parts.push(received === null ? `about ${expected} this week.` : `This week, about ${expected}.`);
    }
    return `Income: ${parts.join(' ')}`;
}

const COPY: Readonly<Record<AppLocale, LocaleCopy>> = {
    'pt-BR': {
        income: incomePt,
        maturity: (name: string, date: string, amount: string | null, others: number): string =>
            `Vence em até 30 dias: ${name} (${date})${optional(amount, ', cerca de ')}.${optional(others > 0 ? String(others) : null, ' E mais ', '.')}`,
        contribution: (month: string): string => `Você ainda não aportou em ${month}.`,
        changes: (items: string): string => `Mudou na carteira: ${items}.`,
        and: ' e '
    },
    en: {
        income: incomeEn,
        maturity: (name: string, date: string, amount: string | null, others: number): string =>
            `Maturing within 30 days: ${name} (${date})${optional(amount, ', about ')}.${optional(others > 0 ? String(others) : null, ' And ', ' more.')}`,
        contribution: (month: string): string => `You have not contributed in ${month} yet.`,
        changes: (items: string): string => `Changed in your portfolio: ${items}.`,
        and: ' and '
    }
};

export function formatMinor(locale: AppLocale, currency: string, minor: number): string {
    const formatter: Intl.NumberFormat = new Intl.NumberFormat(locale, { style: 'currency', currency });
    const digits: number = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return plain(formatter.format(minor / DECIMAL_BASE ** digits));
}

function amountsText(locale: AppLocale, amounts: AmountsByCurrency): string | null {
    const parts: string[] = [...amounts.entries()]
        .filter((entry: [string, number]): boolean => entry[1] > 0)
        .sort((left: [string, number], right: [string, number]): number => left[0].localeCompare(right[0]))
        .map(([currency, minor]: [string, number]): string => formatMinor(locale, currency, minor));
    return parts.length === 0 ? null : parts.join(COPY[locale].and);
}

export function sumByCurrency(entries: readonly { readonly currency: string; readonly amountMinor: number }[]): Map<string, number> {
    const totals: Map<string, number> = new Map();
    for (const entry of entries) {
        totals.set(entry.currency, (totals.get(entry.currency) ?? 0) + entry.amountMinor);
    }
    return totals;
}

export function incomeLine(locale: AppLocale, received: AmountsByCurrency, expected: AmountsByCurrency): SummaryLine | null {
    const receivedText: string | null = amountsText(locale, received);
    const expectedText: string | null = amountsText(locale, expected);
    if (receivedText === null && expectedText === null) {
        return null;
    }
    return { text: COPY[locale].income(receivedText, expectedText), path: AGENDA_PATH };
}

function shortDate(locale: AppLocale, isoDate: string): string {
    const options: Intl.DateTimeFormatOptions =
        locale === 'pt-BR' ? { day: '2-digit', month: '2-digit', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' };
    return plain(new Intl.DateTimeFormat(locale, options).format(new Date(`${isoDate}T00:00:00Z`)));
}

export function maturityLine(locale: AppLocale, glance: MaturityGlance | null): SummaryLine | null {
    if (glance === null) {
        return null;
    }
    const amount: string | null = glance.amountMinor === null ? null : formatMinor(locale, glance.currency, glance.amountMinor);
    return { text: COPY[locale].maturity(glance.name, shortDate(locale, glance.date), amount, glance.others), path: AGENDA_PATH };
}

export function contributionLine(locale: AppLocale, date: string): SummaryLine {
    const month: string = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
    return { text: COPY[locale].contribution(month), path: CONTRIBUTION_PATH };
}

export function changesLine(locale: AppLocale, items: readonly ChangeGlance[]): SummaryLine | null {
    if (items.length === 0) {
        return null;
    }
    const text: string = items.map((item: ChangeGlance): string => `${item.symbol}: ${item.title}`).join('; ');
    return { text: COPY[locale].changes(text), path: CHANGES_PATH };
}

export function changeGlancesOf(items: readonly ChangeItem[], limit: number): ChangeGlance[] {
    return items
        .slice(0, limit)
        .map((item: ChangeItem): ChangeGlance => ({ symbol: item.symbol, title: withoutTrailingStops(item.title) }));
}

const BUY_KIND: string = 'buy';
const CONTRIBUTION_FROM_DAY: number = 20;
export const CONTRIBUTION_LOOKBACK_MONTHS: number = 3;

export function contributionWindowOf(
    date: string
): { readonly monthStart: string; readonly lookbackStart: string; readonly lookbackEnd: string } | null {
    if (Number(date.slice(8, 10)) < CONTRIBUTION_FROM_DAY) {
        return null;
    }
    const year: number = Number(date.slice(0, 4));
    const month: number = Number(date.slice(5, 7)) - 1;
    const monthStart: Date = new Date(Date.UTC(year, month, 1));
    const lookbackStart: Date = new Date(Date.UTC(year, month - CONTRIBUTION_LOOKBACK_MONTHS, 1));
    const lookbackEnd: Date = new Date(monthStart.getTime() - 1);
    return {
        monthStart: monthStart.toISOString().slice(0, 10),
        lookbackStart: lookbackStart.toISOString().slice(0, 10),
        lookbackEnd: lookbackEnd.toISOString().slice(0, 10)
    };
}

export function hasBuy(operations: readonly { readonly kind: string }[]): boolean {
    return operations.some((operation: { readonly kind: string }): boolean => operation.kind === BUY_KIND);
}
