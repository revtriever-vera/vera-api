import { Decimal, DecimalUtil } from '../../../shared/utils/decimal.util';
import { Holding, isDeclared, PortfolioSnapshot } from '../../portfolio/services/portfolio-snapshot.service';
import { MonthlySnapshotEntry, PRICE_QUALITIES, PriceQuality, SNAPSHOT_SOURCES, SnapshotSource } from './portfolio-watch.types';

const FIXED_INCOME_KIND: string = 'fixed_income';

const QUALITY_RANK: Readonly<Record<PriceQuality, number>> = {
    [PRICE_QUALITIES.exact]: 0,
    [PRICE_QUALITIES.estimated]: 1,
    [PRICE_QUALITIES.missing]: 2
};

export function isSnapshotSource(value: string): value is SnapshotSource {
    return value === SNAPSHOT_SOURCES.live || value === SNAPSHOT_SOURCES.rebuilt || value === SNAPSHOT_SOURCES.report;
}

export function isPriceQuality(value: string): value is PriceQuality {
    return value === PRICE_QUALITIES.exact || value === PRICE_QUALITIES.estimated || value === PRICE_QUALITIES.missing;
}

export function snapshotSourceOf(value: string): SnapshotSource {
    return isSnapshotSource(value) ? value : SNAPSHOT_SOURCES.rebuilt;
}

export function priceQualityOf(value: string): PriceQuality {
    return isPriceQuality(value) ? value : PRICE_QUALITIES.missing;
}

function liveQualityOf(holding: Holding): PriceQuality {
    if (holding.missingQuote) {
        return PRICE_QUALITIES.missing;
    }
    return holding.estimated ? PRICE_QUALITIES.estimated : PRICE_QUALITIES.exact;
}

function worstQuality(left: PriceQuality, right: PriceQuality): PriceQuality {
    return QUALITY_RANK[right] > QUALITY_RANK[left] ? right : left;
}

function keyOf(holding: Holding): string {
    return holding.kind === FIXED_INCOME_KIND ? holding.id : (holding.assetId ?? holding.id);
}

function sumQuantity(left: string | null, right: string | null): string | null {
    if (left === null || right === null) {
        return left ?? right;
    }
    return DecimalUtil.of(left).add(right).toFixed();
}

function entryOf(holding: Holding, currency: string): MonthlySnapshotEntry {
    const priceQuality: PriceQuality = liveQualityOf(holding);
    return {
        assetId: keyOf(holding),
        holdingKind: holding.kind,
        classId: holding.classId,
        quantity: holding.kind === FIXED_INCOME_KIND ? null : holding.quantity,
        price: holding.unitPrice,
        priceDate: holding.priceDate,
        valueMinor: priceQuality === PRICE_QUALITIES.missing ? 0 : holding.valueMinor,
        currency,
        source: SNAPSHOT_SOURCES.live,
        priceQuality,
        notClosing: false
    };
}

function merged(kept: MonthlySnapshotEntry, folded: MonthlySnapshotEntry): MonthlySnapshotEntry {
    return {
        ...kept,
        quantity: sumQuantity(kept.quantity, folded.quantity),
        valueMinor: kept.valueMinor + folded.valueMinor,
        price: kept.price ?? folded.price,
        priceDate: kept.priceDate ?? folded.priceDate,
        priceQuality: worstQuality(kept.priceQuality, folded.priceQuality)
    };
}

export function monthlySnapshotEntriesOf(snapshot: PortfolioSnapshot): MonthlySnapshotEntry[] {
    const byKey: Map<string, MonthlySnapshotEntry> = new Map();
    for (const holding of snapshot.holdings) {
        if (holding.isSample || holding.isZeroQuantity || isDeclared(holding)) {
            continue;
        }
        const entry: MonthlySnapshotEntry = entryOf(holding, snapshot.baseCurrency);
        const existing: MonthlySnapshotEntry | undefined = byKey.get(entry.assetId);
        byKey.set(entry.assetId, existing === undefined ? entry : merged(existing, entry));
    }
    return [...byKey.values()];
}

export function missingPriceCountOf(entries: readonly MonthlySnapshotEntry[]): number {
    return entries.filter((entry: MonthlySnapshotEntry): boolean => entry.priceQuality === PRICE_QUALITIES.missing).length;
}

export function completeLiveEntries(entries: readonly MonthlySnapshotEntry[]): MonthlySnapshotEntry[] {
    const live: MonthlySnapshotEntry[] = entries.filter((entry: MonthlySnapshotEntry): boolean => entry.source === SNAPSHOT_SOURCES.live);
    const complete: boolean = live.every((entry: MonthlySnapshotEntry): boolean => entry.priceQuality !== PRICE_QUALITIES.missing);
    return complete ? live : [];
}

function photographedGapOf(rebuilt: MonthlySnapshotEntry, photo: MonthlySnapshotEntry): Decimal | null {
    const priced: boolean = photo.priceQuality !== PRICE_QUALITIES.missing && !rebuilt.notClosing;
    if (!priced || photo.quantity === null || rebuilt.quantity === null || !DecimalUtil.of(photo.quantity).gt(0)) {
        return null;
    }
    const gap: Decimal = DecimalUtil.of(rebuilt.quantity).sub(photo.quantity);
    return gap.isZero() ? null : gap;
}

function adjustmentOf(rebuilt: MonthlySnapshotEntry, photo: MonthlySnapshotEntry): MonthlySnapshotEntry[] {
    const gap: Decimal | null = photographedGapOf(rebuilt, photo);
    if (gap === null) {
        return [];
    }
    const valueMinor: number = DecimalUtil.roundHalfUpToInteger(
        DecimalUtil.of(photo.valueMinor)
            .mul(gap)
            .div(photo.quantity ?? 1)
    );
    return [{ ...photo, quantity: gap.toFixed(), valueMinor, source: SNAPSHOT_SOURCES.rebuilt, notClosing: false }];
}

export function photographedMonthEntriesOf(
    rebuilt: readonly MonthlySnapshotEntry[],
    photo: readonly MonthlySnapshotEntry[]
): MonthlySnapshotEntry[] {
    const byAsset: Map<string, MonthlySnapshotEntry> = new Map<string, MonthlySnapshotEntry>(
        photo.map((entry: MonthlySnapshotEntry): [string, MonthlySnapshotEntry] => [entry.assetId, entry])
    );
    return rebuilt.flatMap((entry: MonthlySnapshotEntry): MonthlySnapshotEntry[] => {
        const photographed: MonthlySnapshotEntry | undefined = byAsset.get(entry.assetId);
        return photographed === undefined ? [entry] : adjustmentOf(entry, photographed);
    });
}

export function monthOf(today: string): string {
    return today.slice(0, 7);
}

export function isLiveSnapshotDay(today: string, requestedMonth: string | null): boolean {
    const month: string = monthOf(today);
    return today === `${month}-01` && (requestedMonth === null || requestedMonth === month);
}

export function monthsBefore(month: string, months: number): string {
    const [year, number]: number[] = month.split('-').map(Number) as [number, number];
    const index: number = year * 12 + (number - 1) - months;
    const cutoffYear: number = Math.floor(index / 12);
    return `${String(cutoffYear).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}
