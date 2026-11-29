import Decimal from 'decimal.js';
import { currencyExponent, DecimalUtil, mulDecimal, toMinor } from '../../../shared/utils/decimal.util';
import { monthEndOf, monthOfDate, monthsFromTo, shiftMonth } from '../../../shared/utils/month.util';
import { assetQuantityOn } from './history-quantities';
import {
    AssetHistory,
    DatedPrice,
    DatedQuantity,
    HISTORY_OPERATION_KINDS,
    HISTORY_UNPRICED_MARKETS,
    HistoryInput,
    HistoryPriceBook,
    HolderLine,
    OwnTrade,
    QuantityOperation,
    TitleHistoryInput,
    TitleValuationPoint
} from './history-rebuild.types';
import { MonthlySnapshotEntry, PRICE_QUALITIES, PriceQuality, SNAPSHOT_SOURCES, SnapshotSource } from './portfolio-watch.types';

const POSITION_KIND: string = 'position';
const FIXED_INCOME_KIND: string = 'fixed_income';
const BRL: string = 'BRL';
const PRICE_SCALE: number = 8;
const PRICE_EVENT_KINDS: ReadonlySet<string> = new Set<string>([HISTORY_OPERATION_KINDS.split, HISTORY_OPERATION_KINDS.reverseSplit]);

interface Priced {
    readonly price: DatedPrice | null;
    readonly quality: PriceQuality;
    readonly source: SnapshotSource;
}

interface Converter {
    readonly base: string;
    readonly date: string;
    readonly prices: HistoryPriceBook;
}

export function closingDateOf(month: string): string {
    return monthEndOf(shiftMonth(month, -1));
}

function brlPerUnitOf(converter: Converter, currency: string): string | null {
    return currency === BRL ? '1' : converter.prices.brlPerUnit(currency, converter.date);
}

export function convertedMinor(nativeMinor: number, currency: string, converter: Converter): number | null {
    if (currency === converter.base) {
        return nativeMinor;
    }
    const nativeRate: string | null = brlPerUnitOf(converter, currency);
    const baseRate: string | null = brlPerUnitOf(converter, converter.base);
    if (nativeRate === null || baseRate === null) {
        return null;
    }
    const major: string = DecimalUtil.of(nativeMinor)
        .div(DecimalUtil.of(10).pow(currencyExponent(currency)))
        .mul(nativeRate)
        .div(baseRate)
        .toFixed();
    return toMinor(major, converter.base);
}

export function lastOwnPrice(trades: readonly OwnTrade[], date: string): DatedPrice | null {
    let found: DatedPrice | null = null;
    for (const trade of trades) {
        if (trade.tradeDate <= date && (found === null || trade.tradeDate >= found.priceDate)) {
            found = { price: trade.unitPrice, priceDate: trade.tradeDate };
        }
    }
    return found;
}

function eventsOf(asset: AssetHistory): QuantityOperation[] {
    const events: Map<string, QuantityOperation> = new Map<string, QuantityOperation>();
    for (const operation of asset.lines.flatMap((line: HolderLine): readonly QuantityOperation[] => line.operations)) {
        const key: string = `${operation.tradeDate}|${operation.kind}`;
        if (PRICE_EVENT_KINDS.has(operation.kind) && !events.has(key)) {
            events.set(key, operation);
        }
    }
    return [...events.values()];
}

function adjustedForEvent(price: Decimal, event: QuantityOperation): Decimal {
    const factor: Decimal = DecimalUtil.of(event.quantity);
    if (factor.isZero()) {
        return price;
    }
    return event.kind === HISTORY_OPERATION_KINDS.split ? price.div(factor) : price.mul(factor);
}

function eventAdjustedPrice(asset: AssetHistory, own: DatedPrice, date: string): DatedPrice {
    const between: QuantityOperation[] = eventsOf(asset).filter(
        (event: QuantityOperation): boolean => event.tradeDate > own.priceDate && event.tradeDate <= date
    );
    if (between.length === 0) {
        return own;
    }
    const price: Decimal = between.reduce(
        (current: Decimal, event: QuantityOperation): Decimal => adjustedForEvent(current, event),
        DecimalUtil.of(own.price)
    );
    return { price: price.toDecimalPlaces(PRICE_SCALE, Decimal.ROUND_HALF_UP).toFixed(), priceDate: own.priceDate };
}

function estimateOf(asset: AssetHistory, date: string): Priced {
    const own: DatedPrice | null = lastOwnPrice(asset.trades, date);
    if (own !== null) {
        return { price: eventAdjustedPrice(asset, own, date), quality: PRICE_QUALITIES.estimated, source: SNAPSHOT_SOURCES.rebuilt };
    }
    if (asset.averagePrice !== null) {
        return {
            price: { price: asset.averagePrice, priceDate: date },
            quality: PRICE_QUALITIES.estimated,
            source: SNAPSHOT_SOURCES.rebuilt
        };
    }
    return { price: null, quality: PRICE_QUALITIES.missing, source: SNAPSHOT_SOURCES.rebuilt };
}

export function priceOf(asset: AssetHistory, month: string, date: string, prices: HistoryPriceBook): Priced {
    if (HISTORY_UNPRICED_MARKETS.has(asset.market)) {
        return { price: null, quality: PRICE_QUALITIES.missing, source: SNAPSHOT_SOURCES.rebuilt };
    }
    const report: DatedPrice | null = prices.reportPrice(month, asset.assetId);
    if (report !== null) {
        return { price: report, quality: PRICE_QUALITIES.exact, source: SNAPSHOT_SOURCES.report };
    }
    const close: DatedPrice | null = prices.sourceClose(asset.assetId, date);
    if (close !== null) {
        return { price: close, quality: PRICE_QUALITIES.exact, source: SNAPSHOT_SOURCES.rebuilt };
    }
    return estimateOf(asset, date);
}

function valueOf(quantity: string, priced: Priced, currency: string, converter: Converter): number | null {
    if (priced.price === null) {
        return null;
    }
    return convertedMinor(toMinor(mulDecimal(quantity, priced.price.price), currency), currency, converter);
}

function positionQuality(held: DatedQuantity, valueMinor: number | null, priced: Priced): PriceQuality {
    if (DecimalUtil.of(held.quantity).isZero()) {
        return PRICE_QUALITIES.exact;
    }
    return valueMinor === null ? PRICE_QUALITIES.missing : priced.quality;
}

function shownPrice(quality: PriceQuality, priced: Priced): DatedPrice | null {
    return quality === PRICE_QUALITIES.missing ? null : priced.price;
}

function positionEntry(asset: AssetHistory, month: string, held: DatedQuantity, input: HistoryInput): MonthlySnapshotEntry {
    const converter: Converter = { base: input.baseCurrency, date: closingDateOf(month), prices: input.prices };
    const priced: Priced = priceOf(asset, month, converter.date, input.prices);
    const valueMinor: number | null = valueOf(held.quantity, priced, asset.currency, converter);
    const quality: PriceQuality = positionQuality(held, valueMinor, priced);
    const shown: DatedPrice | null = shownPrice(quality, priced);
    return {
        assetId: asset.assetId,
        holdingKind: POSITION_KIND,
        classId: asset.classId,
        quantity: held.quantity,
        price: shown?.price ?? null,
        priceDate: shown?.priceDate ?? null,
        valueMinor: shown === null ? 0 : (valueMinor ?? 0),
        currency: input.baseCurrency,
        source: priced.source,
        priceQuality: quality,
        notClosing: held.notClosing
    };
}

function positionEntriesOf(month: string, input: HistoryInput): MonthlySnapshotEntry[] {
    const date: string = closingDateOf(month);
    return input.assets.flatMap((asset: AssetHistory): MonthlySnapshotEntry[] => {
        const held: DatedQuantity = assetQuantityOn(asset.lines, date);
        if (DecimalUtil.of(held.quantity).isZero() && !held.notClosing) {
            return [];
        }
        return [positionEntry(asset, month, held, input)];
    });
}

function titleQuality(valueMinor: number | null, point: TitleValuationPoint): PriceQuality {
    if (valueMinor === null) {
        return PRICE_QUALITIES.missing;
    }
    return point.estimated ? PRICE_QUALITIES.estimated : PRICE_QUALITIES.exact;
}

function titleEntry(title: TitleHistoryInput, month: string, point: TitleValuationPoint, input: HistoryInput): MonthlySnapshotEntry {
    const date: string = closingDateOf(month);
    const valueMinor: number | null = convertedMinor(point.valueMinor, title.currency, {
        base: input.baseCurrency,
        date,
        prices: input.prices
    });
    const quality: PriceQuality = titleQuality(valueMinor, point);
    return {
        assetId: title.titleId,
        holdingKind: FIXED_INCOME_KIND,
        classId: title.classId,
        quantity: null,
        price: null,
        priceDate: valueMinor === null ? null : date,
        valueMinor: valueMinor ?? 0,
        currency: input.baseCurrency,
        source: SNAPSHOT_SOURCES.rebuilt,
        priceQuality: quality,
        notClosing: false
    };
}

function titleEntriesOf(month: string, input: HistoryInput): MonthlySnapshotEntry[] {
    const date: string = closingDateOf(month);
    return input.titles.flatMap((title: TitleHistoryInput): MonthlySnapshotEntry[] => {
        const point: TitleValuationPoint | undefined = title.valuations.get(date);
        return point === undefined ? [] : [titleEntry(title, month, point, input)];
    });
}

export function historyEntriesOf(input: HistoryInput): Map<string, MonthlySnapshotEntry[]> {
    const byMonth: Map<string, MonthlySnapshotEntry[]> = new Map<string, MonthlySnapshotEntry[]>();
    for (const month of input.months) {
        const entries: MonthlySnapshotEntry[] = [...positionEntriesOf(month, input), ...titleEntriesOf(month, input)];
        if (entries.length > 0) {
            byMonth.set(month, entries);
        }
    }
    return byMonth;
}

export function historyMonthsOf(firstDate: string | null, currentMonth: string): string[] {
    return firstDate === null ? [] : monthsFromTo(shiftMonth(monthOfDate(firstDate), 1), currentMonth);
}
