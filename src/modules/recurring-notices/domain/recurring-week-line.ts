import type { SummaryLine } from '../../notices/services/weekly-summary-source.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { formatMoney } from '../../../shared/utils/format-money';
import { weekdayIndexOf } from './notice-dates';
import { WeekAlert, WeekEntry } from './notice-props';

const RECURRING_PATH: string = '/spending/recurring';
const NO_BREAK_SPACE: string = String.fromCodePoint(0xa0);

interface WeekLineCopy {
    readonly one: (name: string, amount: string, when: string) => string;
    readonly many: (count: number, total: string, first: string, when: string) => string;
    readonly about: string;
    readonly today: string;
    readonly onWeekday: readonly string[];
    readonly dayMonth: (month: string, day: string) => string;
    readonly lookAt: (text: string) => string;
    readonly priceUp: (name: string, from: string, to: string, percent: number) => string;
    readonly twice: (name: string, first: string, second: string) => string;
    readonly twoAccounts: (name: string) => string;
}

const COPY: Readonly<Record<AppLocale, WeekLineCopy>> = {
    'pt-BR': {
        one: (name: string, amount: string, when: string): string => `Conta desta semana: ${name}, ${amount}, ${when}.`,
        many: (count: number, total: string, first: string, when: string): string =>
            `Contas desta semana: ${String(count)}, somando ${total}. A primeira é ${first}, ${when}.`,
        about: 'cerca de ',
        today: 'hoje',
        onWeekday: ['no domingo', 'na segunda', 'na terça', 'na quarta', 'na quinta', 'na sexta', 'no sábado'],
        dayMonth: (month: string, day: string): string => `${day}/${month}`,
        lookAt: (text: string): string => `Para olhar: ${text}.`,
        priceUp: (name: string, from: string, to: string, percent: number): string =>
            `${name} subiu de ${from} para ${to} (+${String(percent)}%)`,
        twice: (name: string, first: string, second: string): string => `${name} cobrou 2 vezes, ${first} e ${second}`,
        twoAccounts: (name: string): string => `${name} parece a mesma assinatura em duas contas`
    },
    en: {
        one: (name: string, amount: string, when: string): string => `Bill this week: ${name}, ${amount}, ${when}.`,
        many: (count: number, total: string, first: string, when: string): string =>
            `Bills this week: ${String(count)}, adding up to ${total}. The first is ${first}, ${when}.`,
        about: 'about ',
        today: 'today',
        onWeekday: ['on Sunday', 'on Monday', 'on Tuesday', 'on Wednesday', 'on Thursday', 'on Friday', 'on Saturday'],
        dayMonth: (month: string, day: string): string => `${month}/${day}`,
        lookAt: (text: string): string => `Worth a look: ${text}.`,
        priceUp: (name: string, from: string, to: string, percent: number): string =>
            `${name} went from ${from} to ${to} (+${String(percent)}%)`,
        twice: (name: string, first: string, second: string): string => `${name} charged twice, ${first} and ${second}`,
        twoAccounts: (name: string): string => `${name} looks like the same subscription on two accounts`
    }
};

function money(amountMinor: number, locale: AppLocale): string {
    return formatMoney(amountMinor, locale).replaceAll(NO_BREAK_SPACE, ' ');
}

function whenOf(date: string, today: string, copy: WeekLineCopy): string {
    return date === today ? copy.today : (copy.onWeekday[weekdayIndexOf(date)] ?? '');
}

/** "Contas desta semana: 4, somando R$ 1.230,00. A primeira é Aluguel, na terça." Com algum valor estimado, a soma leva "cerca de". */
export function weekBillsLine(entries: readonly WeekEntry[], today: string, locale: AppLocale): SummaryLine | null {
    const [first]: readonly WeekEntry[] = entries;
    if (first === undefined) {
        return null;
    }
    const copy: WeekLineCopy = COPY[locale];
    const estimate: string = entries.some((entry: WeekEntry): boolean => entry.estimate) ? copy.about : '';
    const when: string = whenOf(first.date, today, copy);
    if (entries.length === 1) {
        return { text: copy.one(first.name, `${estimate}${money(first.amountMinor, locale)}`, when), path: RECURRING_PATH };
    }
    const total: number = entries.reduce((sum: number, entry: WeekEntry): number => sum + entry.amountMinor, 0);
    return { text: copy.many(entries.length, `${estimate}${money(total, locale)}`, first.name, when), path: RECURRING_PATH };
}

function numberOf(values: WeekAlert['values'], key: string): number {
    const value: string | number | undefined = values[key];
    return typeof value === 'number' ? value : 0;
}

function chargeOf(values: WeekAlert['values'], prefix: string, copy: WeekLineCopy, locale: AppLocale): string {
    const value: string | number | undefined = values[`${prefix}Date`];
    const date: string = typeof value === 'string' ? value : '';
    const amount: string = money(numberOf(values, prefix + 'AmountMinor'), locale);
    return `${amount} (${copy.dayMonth(date.slice(5, 7), date.slice(8, 10))})`;
}

function alertText(alert: WeekAlert, copy: WeekLineCopy, locale: AppLocale): string {
    if (alert.kind === 'price_increase') {
        const from: string = money(numberOf(alert.values, 'fromAmountMinor'), locale);
        const to: string = money(numberOf(alert.values, 'toAmountMinor'), locale);
        return copy.priceUp(alert.name, from, to, numberOf(alert.values, 'percent'));
    }
    if (alert.kind === 'duplicate_charge') {
        return copy.twice(alert.name, chargeOf(alert.values, 'first', copy, locale), chargeOf(alert.values, 'second', copy, locale));
    }
    return copy.twoAccounts(alert.name);
}

/** O alerta de recorrência mais recente (aumento de preço, cobrança duplicada, a mesma assinatura em duas contas), ou nenhum. */
export function weekAlertLine(alert: WeekAlert | null, locale: AppLocale): SummaryLine | null {
    if (alert === null) {
        return null;
    }
    const copy: WeekLineCopy = COPY[locale];
    return { text: copy.lookAt(alertText(alert, copy, locale)), path: RECURRING_PATH };
}
