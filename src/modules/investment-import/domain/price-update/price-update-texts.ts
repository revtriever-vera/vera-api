import { AppLocale } from '../../../../shared/i18n/locale';

export const MAX_SUMMARY_CHARS: number = 300;
const MAX_LISTED: number = 5;
const PRICE_DECIMALS: number = 8;
const SEPARATOR: string = ' · ';

export interface PricedSymbol {
    readonly symbol: string;
    readonly price: string;
    readonly currency: string;
}

export interface PriceUpdateSummaryInput {
    readonly updates: readonly PricedSymbol[];
    readonly fresh: readonly string[];
    readonly priceDate: string;
}

interface Words {
    readonly update: string;
    readonly price: readonly [string, string];
    readonly asset: readonly [string, string];
    readonly on: string;
    readonly more: (count: number) => string;
    readonly fresh: readonly [string, string];
    readonly done: string;
}

const WORDS: Readonly<Record<AppLocale, Words>> = {
    'pt-BR': {
        update: 'Atualizar',
        price: ['preço', 'preços'],
        asset: ['ativo', 'ativos'],
        on: 'em',
        more: (count: number): string => `e mais ${String(count)}`,
        fresh: ['já tem cotação automática', 'já têm cotação automática'],
        done: 'Preços atualizados:'
    },
    en: {
        update: 'Update',
        price: ['price', 'prices'],
        asset: ['asset', 'assets'],
        on: 'as of',
        more: (count: number): string => `and ${String(count)} more`,
        fresh: ['already has an automatic quote', 'already have automatic quotes'],
        done: 'Prices updated:'
    }
};

function counted(count: number, forms: readonly [string, string]): string {
    return `${String(count)} ${count === 1 ? forms[0] : forms[1]}`;
}

function moneyOf(price: string, currency: string, locale: AppLocale): string {
    const format: Intl.NumberFormat = new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: PRICE_DECIMALS
    });
    return format.format(Number(price)).replaceAll('\u00a0', ' ');
}

function dayOf(isoDate: string, locale: AppLocale): string {
    return new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(new Date(`${isoDate}T12:00:00Z`));
}

function listed(items: readonly string[], shown: number, words: Words): string {
    const head: string[] = items.slice(0, shown);
    const rest: number = items.length - head.length;
    return [...head, ...(rest > 0 ? [words.more(rest)] : [])].join(SEPARATOR);
}

function summaryWith(input: PriceUpdateSummaryInput, locale: AppLocale, shown: number): string {
    const words: Words = WORDS[locale];
    const prices: string[] = input.updates.map(
        (item: PricedSymbol): string => `${item.symbol} ${moneyOf(item.price, item.currency, locale)}`
    );
    const head: string = `${words.update} ${counted(input.updates.length, words.price)}: ${listed(prices, shown, words)}, ${words.on} ${dayOf(input.priceDate, locale)}.`;
    if (input.fresh.length === 0) {
        return head;
    }
    const fresh: string = `${listed(input.fresh, shown, words)} ${input.fresh.length === 1 ? words.fresh[0] : words.fresh[1]}.`;
    return `${head} ${fresh}`;
}

export function priceUpdateSummary(input: PriceUpdateSummaryInput, locale: AppLocale): string {
    for (let shown: number = MAX_LISTED; shown > 0; shown -= 1) {
        const summary: string = summaryWith(input, locale, shown);
        if (summary.length <= MAX_SUMMARY_CHARS) {
            return summary;
        }
    }
    return summaryWith(input, locale, 0).slice(0, MAX_SUMMARY_CHARS);
}

export function priceUpdateDoneText(updated: number, locale: AppLocale): string {
    const words: Words = WORDS[locale];
    return `${words.done} ${counted(updated, words.asset)}.`;
}
