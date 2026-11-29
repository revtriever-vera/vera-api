import { DecimalUtil } from '../../../../shared/utils/decimal.util';
import { LINE_REASONS } from '../investment-import.types';
import { looksLikeB3Ticker } from '../ticker-shape';
import { FOREIGN_BLOCKS, ForeignPosition, PARSED_SOURCES, ParsedInvestmentStatement, ParsedOperation } from '../investment-statement.types';

const DAY_MS: number = 86_400_000;

import { PRICE_KINDS, PriceKind } from './price-update.types';

export { PRICE_KINDS };
export type { PriceKind };

export interface PriceReadingRules {
    readonly today: string;
    readonly maxAgeDays: number;
    readonly pricePattern: RegExp;
    readonly currencies: ReadonlySet<string>;
}

export interface ReadPrice {
    readonly symbol: string;
    readonly kind: PriceKind;
    readonly quantity: string;
    readonly price: string;
    readonly currency: string;
}

export interface PriceReading {
    readonly priceDate: string;
    readonly prices: readonly ReadPrice[];
}

function dayNumber(isoDate: string): number {
    return Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS);
}

function isPositive(value: string | null): value is string {
    return value !== null && DecimalUtil.of(value).gt(0);
}

function onlyPositions(statement: ParsedInvestmentStatement): boolean {
    return (
        statement.source === PARSED_SOURCES.model &&
        statement.operations.every((operation: ParsedOperation): boolean => operation.check === LINE_REASONS.assumedCost)
    );
}

function kindOf(position: ForeignPosition): PriceKind | null {
    if (position.block === FOREIGN_BLOCKS.crypto) {
        return PRICE_KINDS.crypto;
    }
    if (position.block !== FOREIGN_BLOCKS.equities || looksLikeB3Ticker(position.symbol)) {
        return null;
    }
    return PRICE_KINDS.us;
}

function readPriceOf(position: ForeignPosition, envelopeCurrency: string, rules: PriceReadingRules): ReadPrice | null {
    const kind: PriceKind | null = kindOf(position);
    const currency: string = position.currency ?? envelopeCurrency;
    const price: string | null = isPositive(position.price) && rules.pricePattern.test(position.price) ? position.price : null;
    if (kind === null || price === null || !isPositive(position.quantity) || !rules.currencies.has(currency)) {
        return null;
    }
    return { symbol: position.symbol, kind, quantity: position.quantity, price, currency };
}

function priceDateOf(printed: string | null, rules: PriceReadingRules): string | null {
    if (printed === null || printed > rules.today) {
        return rules.today;
    }
    return dayNumber(rules.today) - dayNumber(printed) > rules.maxAgeDays ? null : printed;
}

function pricesOf(statement: ParsedInvestmentStatement, rules: PriceReadingRules): ReadPrice[] | null {
    const positions: readonly ForeignPosition[] = statement.foreign?.positions ?? [];
    const symbols: ReadonlySet<string> = new Set(positions.map((position: ForeignPosition): string => position.symbol));
    if (positions.length === 0 || symbols.size !== positions.length) {
        return null;
    }
    const prices: (ReadPrice | null)[] = positions.map((position: ForeignPosition): ReadPrice | null =>
        readPriceOf(position, statement.currency, rules)
    );
    return prices.every((price: ReadPrice | null): price is ReadPrice => price !== null) ? prices : null;
}

/**
 * A reading is a price update only when the model read nothing but positions, every one of them a US stock or a crypto
 * coin with a price in BRL or USD, and the printed date (or today, when the print shows none) is within the age a
 * manual price accepts. Anything else stays on the import path.
 */
export function priceReadingOf(statement: ParsedInvestmentStatement, rules: PriceReadingRules): PriceReading | null {
    if (!onlyPositions(statement)) {
        return null;
    }
    const prices: ReadPrice[] | null = pricesOf(statement, rules);
    const priceDate: string | null = priceDateOf(statement.foreign?.periodEnd ?? null, rules);
    return prices === null || priceDate === null ? null : { priceDate, prices };
}
