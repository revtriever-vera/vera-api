import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { sharesBpsOf } from '../../portfolio/services/portfolio-snapshot.service';
import { flowAmountOf } from './evolution-flows';
import {
    ClassContribution,
    ClassValue,
    EvolutionFlow,
    EvolutionIncome,
    EvolutionPoint,
    EvolutionStop,
    PointQuality,
    SeriesInput,
    StopHolding
} from './evolution.types';
import { PRICE_QUALITIES } from './portfolio-watch.types';

const BPS_TOTAL: number = 10000;
const NO_CLASS: string = '';

type ClassTotals = ReadonlyMap<string, number>;

interface Previous {
    readonly stop: EvolutionStop | null;
    readonly totalMinor: number;
}

function bucketOf(classId: string | null): string {
    return classId ?? NO_CLASS;
}

function add(totals: Map<string, number>, classId: string | null, amount: number): void {
    const bucket: string = bucketOf(classId);
    totals.set(bucket, (totals.get(bucket) ?? 0) + amount);
}

function sum(values: Iterable<number>): number {
    let total: number = 0;
    for (const value of values) {
        total += value;
    }
    return total;
}

function missingKeysOf(stop: EvolutionStop | null): Set<string> {
    const holdings: readonly StopHolding[] = stop?.holdings ?? [];
    return new Set<string>(
        holdings
            .filter((holding: StopHolding): boolean => holding.quality === PRICE_QUALITIES.missing)
            .map((holding: StopHolding) => holding.key)
    );
}

function classValuesOf(stop: EvolutionStop): Map<string, number> {
    const totals: Map<string, number> = new Map<string, number>();
    stop.holdings.forEach((holding: StopHolding): void => {
        add(totals, holding.classId, holding.valueMinor);
    });
    return totals;
}

function contributionsOf(index: number, previous: Previous, input: SeriesInput): Map<string, number> {
    const stop: EvolutionStop = input.stops[index] as EvolutionStop;
    const excluded: Set<string> = new Set<string>([...missingKeysOf(previous.stop), ...missingKeysOf(stop)]);
    const totals: Map<string, number> = new Map<string, number>();
    const flows: EvolutionFlow[] = (input.flowsByStop.get(index) ?? []).filter((item: EvolutionFlow): boolean => !excluded.has(item.key));
    for (const flow of flows) {
        add(totals, flow.classId, flowAmountOf(flow, input.baseCurrency, stop.date, input.rateOf) ?? 0);
    }
    return totals;
}

function incomeOf(incomes: readonly EvolutionIncome[]): number {
    const fromOperations: EvolutionIncome[] = incomes.filter((income: EvolutionIncome): boolean => !income.fromLedger);
    const used: EvolutionIncome[] = fromOperations.length > 0 ? fromOperations : [...incomes];
    return sum(used.map((income: EvolutionIncome): number => income.amountMinor));
}

function qualityOf(stop: EvolutionStop, totalMinor: number): PointQuality {
    const estimated: number = sum(
        stop.holdings
            .filter((holding: StopHolding): boolean => holding.quality === PRICE_QUALITIES.estimated)
            .map((holding: StopHolding): number => holding.valueMinor)
    );
    return {
        estimatedShareBps: totalMinor > 0 ? DecimalUtil.roundHalfUpToInteger(DecimalUtil.of(estimated).mul(BPS_TOTAL).div(totalMinor)) : 0,
        missingCount: stop.holdings.filter((holding: StopHolding): boolean => holding.quality === PRICE_QUALITIES.missing).length,
        notClosingCount: stop.holdings.filter((holding: StopHolding): boolean => holding.notClosing).length
    };
}

function byClassOf(classIds: readonly (string | null)[], values: ClassTotals, totalMinor: number): ClassValue[] {
    const amounts: number[] = classIds.map((classId: string | null): number => values.get(bucketOf(classId)) ?? 0);
    const shares: number[] = sharesBpsOf(amounts, totalMinor);
    return classIds.map((classId: string | null, position: number): ClassValue => ({
        classId,
        valueMinor: amounts[position] ?? 0,
        shareBps: shares[position] ?? 0
    }));
}

function contributionByClassOf(classIds: readonly (string | null)[], totals: ClassTotals): ClassContribution[] {
    return classIds.map((classId: string | null): ClassContribution => ({
        classId,
        contributionMinor: totals.get(bucketOf(classId)) ?? 0
    }));
}

function pointOf(index: number, previous: Previous, input: SeriesInput): { point: EvolutionPoint; next: Previous } {
    const stop: EvolutionStop = input.stops[index] as EvolutionStop;
    const values: Map<string, number> = classValuesOf(stop);
    const totalMinor: number = sum(values.values());
    const contributions: Map<string, number> = contributionsOf(index, previous, input);
    const contributionMinor: number = sum(contributions.values());
    const point: EvolutionPoint = {
        kind: stop.kind,
        month: stop.month,
        date: stop.date,
        totalMinor,
        byClass: byClassOf(input.classIds, values, totalMinor),
        contributionMinor,
        contributionByClass: contributionByClassOf(input.classIds, contributions),
        appreciationMinor: totalMinor - previous.totalMinor - contributionMinor,
        incomeMinor: incomeOf(input.incomesByStop.get(index) ?? []),
        quality: qualityOf(stop, totalMinor)
    };
    return { point, next: { stop, totalMinor } };
}

export function evolutionPointsOf(input: SeriesInput): EvolutionPoint[] {
    const points: EvolutionPoint[] = [];
    let previous: Previous = { stop: null, totalMinor: 0 };
    for (let index: number = 0; index < input.stops.length; index += 1) {
        const step: { point: EvolutionPoint; next: Previous } = pointOf(index, previous, input);
        points.push(step.point);
        previous = step.next;
    }
    return points;
}

export function classIdsOf(
    knownClassIds: readonly string[],
    stops: readonly EvolutionStop[],
    flows: readonly EvolutionFlow[]
): (string | null)[] {
    const known: Set<string> = new Set<string>(knownClassIds);
    const used: (string | null)[] = [
        ...stops.flatMap((stop: EvolutionStop): (string | null)[] => stop.holdings.map((holding: StopHolding) => holding.classId)),
        ...flows.map((flow: EvolutionFlow): string | null => flow.classId)
    ];
    const unknown: boolean = used.some((classId: string | null): boolean => classId === null || !known.has(classId));
    return unknown ? [...knownClassIds, null] : [...knownClassIds];
}
