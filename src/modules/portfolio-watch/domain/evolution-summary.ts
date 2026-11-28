import { monthOfDate } from '../../../shared/utils/month.util';
import { flowAmountOf } from './evolution-flows';
import {
    ClassContribution,
    ClassValue,
    EVOLUTION_POINT_KINDS,
    EvolutionFlow,
    EvolutionPeriod,
    EvolutionPoint,
    EvolutionStop,
    FirstContribution,
    MonthWindow,
    RankingEntry,
    RateLookup
} from './evolution.types';

interface RankedClass {
    readonly entry: RankingEntry;
    readonly order: number;
    readonly hasValue: boolean;
}

function inWindow(point: EvolutionPoint, window: MonthWindow): boolean {
    const month: string = point.kind === EVOLUTION_POINT_KINDS.today ? window.currentMonth : (point.month ?? '');
    const afterFrom: boolean = window.from === null || month >= window.from;
    const beforeTo: boolean = window.to === null || month <= window.to;
    return afterFrom && beforeTo;
}

export function windowOf(points: readonly EvolutionPoint[], window: MonthWindow): EvolutionPoint[] {
    return points.filter((point: EvolutionPoint): boolean => inWindow(point, window));
}

function after(points: readonly EvolutionPoint[]): EvolutionPoint[] {
    return points.slice(1);
}

function total(points: readonly EvolutionPoint[], pick: (point: EvolutionPoint) => number): number {
    return points.reduce((sum: number, point: EvolutionPoint): number => sum + pick(point), 0);
}

function classContributionOf(points: readonly EvolutionPoint[], position: number): number {
    return total(points, (point: EvolutionPoint): number => point.contributionByClass[position]?.contributionMinor ?? 0);
}

export function periodOf(points: readonly EvolutionPoint[]): EvolutionPeriod | null {
    const first: EvolutionPoint | undefined = points[0];
    const last: EvolutionPoint | undefined = points.at(-1);
    if (first === undefined || last === undefined) {
        return null;
    }
    const later: EvolutionPoint[] = after(points);
    return {
        fromDate: first.date,
        toDate: last.date,
        startMinor: first.totalMinor,
        endMinor: last.totalMinor,
        contributionMinor: total(later, (point: EvolutionPoint): number => point.contributionMinor),
        appreciationMinor: total(later, (point: EvolutionPoint): number => point.appreciationMinor),
        incomeMinor: total(later, (point: EvolutionPoint): number => point.incomeMinor),
        contributionByClass: first.contributionByClass.map((item: ClassContribution, position: number): ClassContribution => ({
            classId: item.classId,
            contributionMinor: classContributionOf(later, position)
        }))
    };
}

function classValueAt(point: EvolutionPoint, position: number): ClassValue | undefined {
    return point.byClass[position];
}

function rankedOf(points: readonly EvolutionPoint[], position: number, classId: string | null): RankedClass {
    const first: EvolutionPoint = points[0] as EvolutionPoint;
    const last: EvolutionPoint = points.at(-1) as EvolutionPoint;
    const startMinor: number = classValueAt(first, position)?.valueMinor ?? 0;
    const endMinor: number = classValueAt(last, position)?.valueMinor ?? 0;
    const contributionMinor: number = classContributionOf(after(points), position);
    const entry: RankingEntry = {
        classId,
        startMinor,
        endMinor,
        variationMinor: endMinor - startMinor,
        contributionMinor,
        appreciationMinor: endMinor - startMinor - contributionMinor,
        startShareBps: classValueAt(first, position)?.shareBps ?? 0,
        endShareBps: classValueAt(last, position)?.shareBps ?? 0
    };
    const hasValue: boolean =
        contributionMinor !== 0 || points.some((point: EvolutionPoint): boolean => (classValueAt(point, position)?.valueMinor ?? 0) !== 0);
    return { entry, order: position, hasValue };
}

function compareRanked(left: RankedClass, right: RankedClass): number {
    if (left.hasValue !== right.hasValue) {
        return left.hasValue ? -1 : 1;
    }
    return right.entry.variationMinor - left.entry.variationMinor || left.order - right.order;
}

export function rankingOf(points: readonly EvolutionPoint[]): RankingEntry[] {
    const first: EvolutionPoint | undefined = points[0];
    if (first === undefined) {
        return [];
    }
    return first.byClass
        .map((item: ClassValue, position: number): RankedClass => rankedOf(points, position, item.classId))
        .sort(compareRanked)
        .map((ranked: RankedClass): RankingEntry => ranked.entry);
}

export function firstContributionOf(
    stops: readonly EvolutionStop[],
    flowsByStop: ReadonlyMap<number, readonly EvolutionFlow[]>,
    baseCurrency: string,
    rateOf: RateLookup
): FirstContribution | null {
    let earliest: string | null = null;
    let totalMinor: number = 0;
    for (const [index, flows] of flowsByStop) {
        const date: string = stops[index]?.date ?? '';
        totalMinor += flows.reduce(
            (sum: number, flow: EvolutionFlow): number => sum + (flowAmountOf(flow, baseCurrency, date, rateOf) ?? 0),
            0
        );
        earliest = flows.reduce(
            (found: string | null, flow: EvolutionFlow): string => (found === null || flow.date < found ? flow.date : found),
            earliest
        );
    }
    return earliest === null ? null : { month: monthOfDate(earliest), totalMinor };
}
