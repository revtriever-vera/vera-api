import { Holding } from '../../portfolio/services/portfolio-snapshot.service';
import { closingDateOf } from './history-entries';
import { ClassResolver, EVOLUTION_POINT_KINDS, EvolutionStop, EvolutionTitleRow, StopHolding } from './evolution.types';
import { MonthlySnapshotEntry, PRICE_QUALITIES, PriceQuality } from './portfolio-watch.types';

const FIXED_INCOME_KIND: string = 'fixed_income';

export type TodayHolding = Pick<
    Holding,
    'kind' | 'id' | 'assetId' | 'classId' | 'valueMinor' | 'missingQuote' | 'missingRate' | 'estimated' | 'matured' | 'isSample'
>;

export interface MaturedTitle {
    readonly key: string;
    readonly maturityDate: string;
    readonly holding: StopHolding;
}

export function todayKeyOf(holding: TodayHolding): string {
    return holding.kind === FIXED_INCOME_KIND ? holding.id : (holding.assetId ?? holding.id);
}

export function classResolverOf(holdings: readonly TodayHolding[], knownClassIds: ReadonlySet<string>): ClassResolver {
    const today: Map<string, string> = new Map<string, string>();
    for (const holding of holdings) {
        const key: string = todayKeyOf(holding);
        if (holding.classId !== null && !today.has(key)) {
            today.set(key, holding.classId);
        }
    }
    return (key: string, fallback: string | null): string | null => {
        const found: string | undefined = today.get(key);
        if (found !== undefined) {
            return found;
        }
        return fallback !== null && knownClassIds.has(fallback) ? fallback : null;
    };
}

function todayQualityOf(holding: TodayHolding): PriceQuality {
    if (holding.missingQuote || holding.missingRate) {
        return PRICE_QUALITIES.missing;
    }
    return holding.estimated ? PRICE_QUALITIES.estimated : PRICE_QUALITIES.exact;
}

export function todayStopOf(holdings: readonly TodayHolding[], today: string): EvolutionStop {
    return {
        kind: EVOLUTION_POINT_KINDS.today,
        month: null,
        date: today,
        holdings: holdings.map((holding: TodayHolding): StopHolding => ({
            key: todayKeyOf(holding),
            classId: holding.classId,
            valueMinor: holding.valueMinor,
            quality: todayQualityOf(holding),
            notClosing: false
        }))
    };
}

export function maturedTitlesOf(
    holdings: readonly TodayHolding[],
    titles: readonly EvolutionTitleRow[],
    baseCurrency: string
): MaturedTitle[] {
    const byId: Map<string, EvolutionTitleRow> = new Map<string, EvolutionTitleRow>(
        titles.map((title: EvolutionTitleRow): [string, EvolutionTitleRow] => [title.titleId, title])
    );
    return holdings.flatMap((holding: TodayHolding): MaturedTitle[] => {
        const title: EvolutionTitleRow | undefined = byId.get(holding.id);
        if (holding.kind !== FIXED_INCOME_KIND || !holding.matured || holding.isSample || title === undefined) {
            return [];
        }
        const quality: PriceQuality = title.currency === baseCurrency ? PRICE_QUALITIES.exact : PRICE_QUALITIES.estimated;
        return [
            {
                key: holding.id,
                maturityDate: title.maturityDate,
                holding: { key: holding.id, classId: holding.classId, valueMinor: holding.valueMinor, quality, notClosing: false }
            }
        ];
    });
}

function entryHoldingOf(entry: MonthlySnapshotEntry, resolve: ClassResolver): StopHolding {
    return {
        key: entry.assetId,
        classId: resolve(entry.assetId, entry.classId),
        valueMinor: entry.valueMinor,
        quality: entry.priceQuality,
        notClosing: entry.notClosing
    };
}

function monthStopOf(
    month: string,
    entries: readonly MonthlySnapshotEntry[],
    resolve: ClassResolver,
    matured: readonly MaturedTitle[]
): EvolutionStop {
    const date: string = closingDateOf(month);
    const holdings: StopHolding[] = entries.map((entry: MonthlySnapshotEntry): StopHolding => entryHoldingOf(entry, resolve));
    const present: Set<string> = new Set<string>(holdings.map((holding: StopHolding): string => holding.key));
    const filled: StopHolding[] = matured
        .filter((title: MaturedTitle): boolean => date >= title.maturityDate && !present.has(title.key))
        .map((title: MaturedTitle): StopHolding => title.holding);
    return { kind: EVOLUTION_POINT_KINDS.month, month, date, holdings: [...holdings, ...filled] };
}

export function monthStopsOf(
    history: ReadonlyMap<string, readonly MonthlySnapshotEntry[]>,
    resolve: ClassResolver,
    matured: readonly MaturedTitle[]
): EvolutionStop[] {
    return [...history.keys()]
        .sort((left: string, right: string): number => left.localeCompare(right))
        .map((month: string): EvolutionStop => monthStopOf(month, history.get(month) ?? [], resolve, matured));
}
