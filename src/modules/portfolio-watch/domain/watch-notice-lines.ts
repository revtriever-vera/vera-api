import type { NoticeData, NoticeLine, NoticeLineRenderer } from '../../notices/services/notice-type.registry';
import { AppLocale } from '../../../shared/i18n/locale';
import { WATCH_NOTICE_TYPES } from './portfolio-agenda.types';

const ASSETS_PATH: string = '/portfolio/assets';
const NO_BREAK_SPACE: string = String.fromCodePoint(0xa0);
const NARROW_NO_BREAK_SPACE: string = String.fromCodePoint(0x202f);
const MAX_UNIT_FRACTION_DIGITS: number = 8;
const DECIMAL_BASE: number = 10;

interface Format {
    readonly forAccount: (data: NoticeData) => string | null;
    readonly perUnit: (data: NoticeData) => string | null;
    readonly short: (isoDate: string) => string;
    readonly long: (isoDate: string) => string;
}

interface LocaleLines {
    readonly payment: (name: string, amount: string | null) => string;
    readonly exDate: (name: string, perUnit: string | null, payment: string | null) => string;
    readonly assembly: (name: string, days: string, date: string) => string;
    readonly maturity: (name: string, days: number, date: string, amount: string | null) => string;
}

function plain(text: string): string {
    return text.replaceAll(NO_BREAK_SPACE, ' ').replaceAll(NARROW_NO_BREAK_SPACE, ' ');
}

function suffix(amount: string | null, prefix: string): string {
    return amount === null ? '.' : ': ' + prefix + amount + '.';
}

function part(value: string | null, before: string, after: string): string {
    return value === null ? '' : before + value + after;
}

function whenPt(days: number): string {
    if (days === 0) {
        return 'hoje';
    }
    return days === 1 ? 'amanhã' : 'em ' + String(days) + ' dias';
}

function whenEn(days: number): string {
    if (days === 0) {
        return 'today';
    }
    return days === 1 ? 'tomorrow' : 'in ' + String(days) + ' days';
}

const LINES: Readonly<Record<AppLocale, LocaleLines>> = {
    'pt-BR': {
        payment: (name: string, amount: string | null): string =>
            amount === null ? `Hoje cai o provento de ${name}.` : `Hoje cai o provento de ${name}: cerca de ${amount} para você.`,
        exDate: (name: string, perUnit: string | null, payment: string | null): string =>
            `Amanhã é a data-com de ${name}${part(perUnit, ': ', ' por cota')}.${part(payment, ' Pagamento em ', '.')}`,
        assembly: (name: string, days: string, date: string): string => `Em ${days} dias, em ${date}, tem assembleia de ${name}.`,
        maturity: (name: string, days: number, date: string, amount: string | null): string =>
            `${name} vence ${whenPt(days)}, em ${date}${suffix(amount, 'cerca de ')}`
    },
    en: {
        payment: (name: string, amount: string | null): string =>
            amount === null ? `${name} income is paid today.` : `${name} income is paid today: about ${amount} for you.`,
        exDate: (name: string, perUnit: string | null, payment: string | null): string =>
            `Tomorrow is the ex-date of ${name}${part(perUnit, ': ', ' per share')}.${part(payment, ' Payment on ', '.')}`,
        assembly: (name: string, days: string, date: string): string => `In ${days} days, on ${date}, there is an assembly of ${name}.`,
        maturity: (name: string, days: number, date: string, amount: string | null): string =>
            `${name} matures ${whenEn(days)}, on ${date}${suffix(amount, 'about ')}`
    }
};

const DATE_OPTIONS: Readonly<Record<AppLocale, { short: Intl.DateTimeFormatOptions; long: Intl.DateTimeFormatOptions }>> = {
    'pt-BR': {
        short: { day: '2-digit', month: '2-digit', timeZone: 'UTC' },
        long: { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }
    },
    en: {
        short: { day: 'numeric', month: 'short', timeZone: 'UTC' },
        long: { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }
    }
};

function currencyOf(data: NoticeData): string {
    return data['currency'] === undefined || data['currency'] === '' ? 'BRL' : data['currency'];
}

function forAccountIn(locale: AppLocale): (data: NoticeData) => string | null {
    return (data: NoticeData): string | null => {
        const minor: string = data['amountForAccountMinor'] ?? '';
        if (minor === '') {
            return null;
        }
        const formatter: Intl.NumberFormat = new Intl.NumberFormat(locale, { style: 'currency', currency: currencyOf(data) });
        const digits: number = formatter.resolvedOptions().maximumFractionDigits ?? 2;
        return plain(formatter.format(Number(minor) / DECIMAL_BASE ** digits));
    };
}

function perUnitIn(locale: AppLocale): (data: NoticeData) => string | null {
    return (data: NoticeData): string | null => {
        const amount: string = data['amountPerUnit'] ?? '';
        if (amount === '') {
            return null;
        }
        const formatter: Intl.NumberFormat = new Intl.NumberFormat(locale, {
            style: 'currency',
            currency: currencyOf(data),
            minimumFractionDigits: 2,
            maximumFractionDigits: MAX_UNIT_FRACTION_DIGITS
        });
        return plain(formatter.format(Number(amount)));
    };
}

function formatOf(locale: AppLocale): Format {
    const short: Intl.DateTimeFormat = new Intl.DateTimeFormat(locale, DATE_OPTIONS[locale].short);
    const long: Intl.DateTimeFormat = new Intl.DateTimeFormat(locale, DATE_OPTIONS[locale].long);
    return {
        forAccount: forAccountIn(locale),
        perUnit: perUnitIn(locale),
        short: (isoDate: string): string => plain(short.format(new Date(`${isoDate}T00:00:00Z`))),
        long: (isoDate: string): string => plain(long.format(new Date(`${isoDate}T00:00:00Z`)))
    };
}

function lineOf(text: string): NoticeLine {
    return { text, path: ASSETS_PATH };
}

export const paymentTodayLine: NoticeLineRenderer = (data: NoticeData, locale: AppLocale): NoticeLine =>
    lineOf(LINES[locale].payment(data['name'] ?? '', formatOf(locale).forAccount(data)));

export const exDateTomorrowLine: NoticeLineRenderer = (data: NoticeData, locale: AppLocale): NoticeLine => {
    const format: Format = formatOf(locale);
    const paymentDate: string = data['paymentDate'] ?? '';
    return lineOf(LINES[locale].exDate(data['name'] ?? '', format.perUnit(data), paymentDate === '' ? null : format.short(paymentDate)));
};

export const assemblySoonLine: NoticeLineRenderer = (data: NoticeData, locale: AppLocale): NoticeLine =>
    lineOf(LINES[locale].assembly(data['name'] ?? '', data['days'] ?? '', formatOf(locale).short(data['date'] ?? '')));

export const maturitySoonLine: NoticeLineRenderer = (data: NoticeData, locale: AppLocale): NoticeLine => {
    const format: Format = formatOf(locale);
    return lineOf(
        LINES[locale].maturity(data['name'] ?? '', Number(data['days'] ?? 0), format.long(data['date'] ?? ''), format.forAccount(data))
    );
};

export const WATCH_NOTICE_LINES: Readonly<Record<string, NoticeLineRenderer>> = {
    [WATCH_NOTICE_TYPES.paymentToday]: paymentTodayLine,
    [WATCH_NOTICE_TYPES.exDateTomorrow]: exDateTomorrowLine,
    [WATCH_NOTICE_TYPES.assemblySoon]: assemblySoonLine,
    [WATCH_NOTICE_TYPES.fixedIncomeMaturitySoon]: maturitySoonLine
};
