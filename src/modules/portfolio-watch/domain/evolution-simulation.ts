import { currencyExponent, DecimalUtil, mulDecimal, toMinor } from '../../../shared/utils/decimal.util';
import { sharesBpsOf } from '../../portfolio/services/portfolio-snapshot.service';
import { ClassValue } from './evolution.types';
import { isFixedIncomeTitle, isSimulatedHolding, SimulationHolding } from './simulation-inputs';
import {
    CORPORATE_EVENT_RATIO_JUMP,
    Simulation,
    SIMULATION_EXCLUSION_REASONS,
    SIMULATION_MIN_COVERAGE_BPS,
    SIMULATION_POINT_KINDS,
    SIMULATION_STATUSES,
    SimulationClose,
    SimulationExclusion,
    SimulationExclusionReason,
    SimulationFactor,
    SimulationInput,
    SimulationPair,
    SimulationPoint,
    SimulationRates,
    SimulationSourceData
} from './simulation.types';

const BPS_TOTAL: number = 10000;
const NO_CLASS: string = '';
const REAL: string = 'BRL';
const MANUAL_SOURCE: string = 'manual';

interface Context {
    readonly weeks: readonly string[];
    readonly baseCurrency: string;
    readonly rates: SimulationRates;
    readonly closes: ReadonlyMap<string, SimulationClose>;
    readonly freeHistory: ReadonlySet<string>;
    readonly factors: SimulationSourceData['factors'];
    readonly pendingAssets: ReadonlySet<string>;
}

interface Series {
    readonly holding: SimulationHolding;
    readonly values: readonly number[];
    readonly estimated: readonly boolean[];
}

type Valued =
    | { readonly kind: 'series'; readonly series: Series }
    | { readonly kind: 'excluded'; readonly reason: SimulationExclusionReason }
    | { readonly kind: 'pending' };

interface Window {
    readonly weeks: string[];
    readonly building: boolean;
    readonly pendingAssets: Set<string>;
}

function allPresent<T>(values: readonly (T | null | undefined)[]): values is readonly T[] {
    return values.every((value: T | null | undefined): boolean => value !== null && value !== undefined);
}

function pairKeyOf(assetId: string, week: string): string {
    return `${assetId}|${week}`;
}

function keyOf(holding: SimulationHolding): string {
    return isFixedIncomeTitle(holding) ? holding.id : (holding.assetId ?? holding.id);
}

function excluded(reason: SimulationExclusionReason): Valued {
    return { kind: 'excluded', reason };
}

function windowOf(source: SimulationSourceData): Window {
    const newest: string | undefined = source.weeks.at(-1);
    const newestPending: boolean = source.pending.some((pair: SimulationPair): boolean => pair.periodEnd === newest);
    const older: SimulationPair[] = source.pending.filter((pair: SimulationPair): boolean => pair.periodEnd !== newest);
    return {
        weeks: newestPending ? source.weeks.slice(0, -1) : [...source.weeks],
        building: older.length > 0,
        pendingAssets: new Set<string>(older.map((pair: SimulationPair): string => pair.assetId))
    };
}

function brlPerUnitOf(rates: SimulationRates, currency: string, date: string): string | null {
    return currency === REAL ? '1' : (rates.get(currency)?.get(date) ?? null);
}

function toBase(nativeMinor: number, currency: string, date: string, context: Context): number | null {
    if (currency === context.baseCurrency) {
        return nativeMinor;
    }
    const nativeRate: string | null = brlPerUnitOf(context.rates, currency, date);
    const baseRate: string | null = brlPerUnitOf(context.rates, context.baseCurrency, date);
    if (nativeRate === null || baseRate === null) {
        return null;
    }
    const major: string = DecimalUtil.of(nativeMinor)
        .div(DecimalUtil.of(10).pow(currencyExponent(currency)))
        .mul(nativeRate)
        .div(baseRate)
        .toFixed();
    return toMinor(major, context.baseCurrency);
}

function weeklyClosesOf(assetId: string, context: Context): SimulationClose[] | null {
    const closes: SimulationClose[] = [];
    for (const week of context.weeks) {
        const close: SimulationClose | undefined = context.closes.get(pairKeyOf(assetId, week));
        if (close === undefined || close.missed || close.price === null) {
            return null;
        }
        closes.push(close);
    }
    return closes;
}

function ratioOf(close: SimulationClose): number | null {
    const adjusted: number = Number(close.adjustedPrice);
    return close.adjustedPrice === null || adjusted <= 0 ? null : Number(close.price) / adjusted;
}

export function hasCorporateEvent(closes: readonly SimulationClose[]): boolean {
    const ratios: number[] = closes.flatMap((close: SimulationClose): number[] => {
        const ratio: number | null = ratioOf(close);
        return ratio === null ? [] : [ratio];
    });
    return ratios.some((ratio: number, index: number): boolean => {
        const previous: number | undefined = ratios[index - 1];
        return previous !== undefined && Math.abs(ratio / previous - 1) > CORPORATE_EVENT_RATIO_JUMP;
    });
}

function positionSeries(holding: SimulationHolding, closes: readonly SimulationClose[], context: Context): Valued {
    const quantity: string = holding.quantity ?? '0';
    const values: (number | null)[] = closes.map((close: SimulationClose, index: number): number | null =>
        toBase(toMinor(mulDecimal(quantity, close.price ?? '0'), close.currency), close.currency, context.weeks[index] ?? '', context)
    );
    if (!allPresent(values)) {
        return excluded(SIMULATION_EXCLUSION_REASONS.noRate);
    }
    return { kind: 'series', series: { holding, values, estimated: values.map((): boolean => false) } };
}

function positionValued(holding: SimulationHolding, context: Context): Valued {
    const assetId: string = holding.assetId ?? '';
    if (holding.valueSource === MANUAL_SOURCE) {
        return excluded(SIMULATION_EXCLUSION_REASONS.manualPrice);
    }
    if (!context.freeHistory.has(assetId)) {
        return excluded(SIMULATION_EXCLUSION_REASONS.noFreeHistory);
    }
    if (context.pendingAssets.has(assetId)) {
        return { kind: 'pending' };
    }
    const closes: SimulationClose[] | null = holding.quantity === null ? null : weeklyClosesOf(assetId, context);
    if (closes === null) {
        return excluded(SIMULATION_EXCLUSION_REASONS.noPrice);
    }
    return hasCorporateEvent(closes) ? excluded(SIMULATION_EXCLUSION_REASONS.corporateEvent) : positionSeries(holding, closes, context);
}

function weeklyFactorsOf(holding: SimulationHolding, context: Context): (SimulationFactor | undefined)[] {
    const factors: readonly SimulationFactor[] | null | undefined = context.factors.get(holding.id);
    const byDate: Map<string, SimulationFactor> = new Map<string, SimulationFactor>(
        (factors ?? []).map((factor: SimulationFactor): [string, SimulationFactor] => [factor.date, factor])
    );
    return context.weeks.map((week: string): SimulationFactor | undefined => byDate.get(week));
}

function titleValued(holding: SimulationHolding, context: Context): Valued {
    const weekly: (SimulationFactor | undefined)[] = weeklyFactorsOf(holding, context);
    if (!allPresent(weekly)) {
        return excluded(SIMULATION_EXCLUSION_REASONS.noPrice);
    }
    const values: (number | null)[] = weekly.map((factor: SimulationFactor): number | null =>
        toBase(
            DecimalUtil.roundHalfUpToInteger(DecimalUtil.of(holding.nativeValueMinor).mul(factor.factor)),
            holding.nativeCurrency,
            factor.date,
            context
        )
    );
    if (!allPresent(values)) {
        return excluded(SIMULATION_EXCLUSION_REASONS.noRate);
    }
    return { kind: 'series', series: { holding, values, estimated: weekly.map((factor: SimulationFactor): boolean => factor.estimated) } };
}

function valuedOf(holding: SimulationHolding, context: Context): Valued {
    return isFixedIncomeTitle(holding) ? titleValued(holding, context) : positionValued(holding, context);
}

function classIdsOf(input: SimulationInput, series: readonly Series[]): (string | null)[] {
    const known: ReadonlySet<string> = new Set<string>(input.classIds);
    const withoutClass: boolean = series.some((item: Series): boolean => item.holding.classId === null || !known.has(item.holding.classId));
    return withoutClass ? [...input.classIds, null] : [...input.classIds];
}

function byClassOf(classIds: readonly (string | null)[], entries: readonly [string | null, number][], total: number): ClassValue[] {
    const known: ReadonlySet<string> = new Set<string>(
        classIds.flatMap((classId: string | null): string[] => (classId === null ? [] : [classId]))
    );
    const totals: Map<string, number> = new Map<string, number>();
    for (const [classId, value] of entries) {
        const bucket: string = classId !== null && known.has(classId) ? classId : NO_CLASS;
        totals.set(bucket, (totals.get(bucket) ?? 0) + value);
    }
    const amounts: number[] = classIds.map((classId: string | null): number => totals.get(classId ?? NO_CLASS) ?? 0);
    const shares: number[] = sharesBpsOf(amounts, total);
    return classIds.map((classId: string | null, index: number): ClassValue => ({
        classId,
        valueMinor: amounts[index] ?? 0,
        shareBps: shares[index] ?? 0
    }));
}

function pointOf(
    kind: SimulationPoint['kind'],
    date: string,
    entries: readonly [string | null, number][],
    classIds: readonly (string | null)[],
    estimated: boolean
): SimulationPoint {
    const totalMinor: number = entries.reduce((sum: number, [, value]: [string | null, number]): number => sum + value, 0);
    return { kind, date, totalMinor, byClass: byClassOf(classIds, entries, totalMinor), estimated };
}

function pointsOf(input: SimulationInput, weeks: readonly string[], series: readonly Series[]): SimulationPoint[] {
    const classIds: (string | null)[] = classIdsOf(input, series);
    const weekly: SimulationPoint[] = weeks.map((week: string, index: number): SimulationPoint =>
        pointOf(
            SIMULATION_POINT_KINDS.week,
            week,
            series.map((item: Series): [string | null, number] => [item.holding.classId, item.values[index] ?? 0]),
            classIds,
            series.some((item: Series): boolean => item.estimated[index] === true)
        )
    );
    const today: SimulationPoint = pointOf(
        SIMULATION_POINT_KINDS.today,
        input.today,
        series.map((item: Series): [string | null, number] => [item.holding.classId, item.holding.valueMinor]),
        classIds,
        series.some((item: Series): boolean => item.holding.estimated)
    );
    return [...weekly, today];
}

function contextOf(input: SimulationInput, window: Window): Context {
    return {
        weeks: window.weeks,
        baseCurrency: input.baseCurrency,
        rates: input.source.rates,
        closes: new Map<string, SimulationClose>(
            input.source.closes.map((close: SimulationClose): [string, SimulationClose] => [
                pairKeyOf(close.assetId, close.periodEnd),
                close
            ])
        ),
        freeHistory: input.source.freeHistory,
        factors: input.source.factors,
        pendingAssets: window.pendingAssets
    };
}

function bpsOf(part: number, total: number): number {
    return total <= 0 ? 0 : Math.floor((part * BPS_TOTAL) / total);
}

interface Basket {
    readonly series: Series[];
    readonly excluded: SimulationExclusion[];
    readonly pendingMinor: number;
}

function basketOf(holdings: readonly SimulationHolding[], context: Context): Basket {
    const basket: { series: Series[]; excluded: SimulationExclusion[]; pendingMinor: number } = {
        series: [],
        excluded: [],
        pendingMinor: 0
    };
    for (const holding of holdings) {
        const valued: Valued = valuedOf(holding, context);
        if (valued.kind === 'series') {
            basket.series.push(valued.series);
            continue;
        }
        basket.pendingMinor += valued.kind === 'pending' ? holding.valueMinor : 0;
        basket.excluded.push({
            key: keyOf(holding),
            holdingKind: holding.kind,
            valueMinor: holding.valueMinor,
            reason: valued.kind === 'pending' ? SIMULATION_EXCLUSION_REASONS.noPrice : valued.reason
        });
    }
    return basket;
}

export function simulationOf(input: SimulationInput): Simulation | null {
    const window: Window = windowOf(input.source);
    const holdings: SimulationHolding[] = input.holdings.filter(isSimulatedHolding);
    const totalMinor: number = holdings.reduce((sum: number, holding: SimulationHolding): number => sum + holding.valueMinor, 0);
    const basket: Basket = basketOf(holdings, contextOf(input, window));
    const includedMinor: number = basket.series.reduce((sum: number, item: Series): number => sum + item.holding.valueMinor, 0);
    const first: string | undefined = window.weeks[0];
    if (first === undefined || bpsOf(includedMinor + basket.pendingMinor, totalMinor) < SIMULATION_MIN_COVERAGE_BPS) {
        return null;
    }
    return {
        status: window.building ? SIMULATION_STATUSES.building : SIMULATION_STATUSES.ready,
        fromDate: first,
        toDate: input.today,
        coverageBps: bpsOf(includedMinor, totalMinor),
        points: pointsOf(input, window.weeks, basket.series),
        excluded: basket.excluded
    };
}
