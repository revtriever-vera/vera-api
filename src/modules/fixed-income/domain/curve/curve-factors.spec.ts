import { describe, expect, it } from 'vitest';
import { makeTerms, seriesOf } from '../../../../../test/support/fixed-income-fixtures';
import { addDays, isWeekday } from './business-days';
import { CurveFactor, curveFactorsOf } from './curve-factors';
import { INDEXERS, SeriesPoint } from './curve.types';
import { annualRateFactor } from './prefixed-factor';

const FRIDAYS: readonly string[] = ['2025-01-10', '2025-01-17', '2025-01-24', '2025-01-31'];
const TODAY: string = '2025-02-05';
const TEN_THOUSAND_MINOR: number = 1_000_000;

function varyingCdi(from: string, toInclusive: string): SeriesPoint[] {
    const points: SeriesPoint[] = [];
    let index: number = 0;
    for (let date: string = from; date <= toInclusive; date = addDays(date, 1)) {
        if (isWeekday(date)) {
            points.push({ date, value: index % 2 === 0 ? '0.0412' : '0.0455' });
            index += 1;
        }
    }
    return points;
}

function cdiAccrued(points: readonly SeriesPoint[], from: string, to: string): number {
    return points
        .filter((point: SeriesPoint): boolean => point.date >= from && point.date < to)
        .reduce((factor: number, point: SeriesPoint): number => factor * (1 + Number(point.value) / 100), 1);
}

function businessDaysBetween(from: string, to: string): number {
    let days: number = 0;
    for (let date: string = from; date < to; date = addDays(date, 1)) {
        days += isWeekday(date) ? 1 : 0;
    }
    return days;
}

describe('curveFactorsOf', () => {
    it('um CDB de 100% do CDI segue a razão dos acúmulos do CDI entre cada sexta e hoje, com erro de até 1 centavo em R$ 10.000,00', () => {
        const points: SeriesPoint[] = varyingCdi('2025-01-02', '2025-02-10');
        const factors: CurveFactor[] | null = curveFactorsOf(makeTerms({ appliedAt: '2024-06-03' }), seriesOf(points), FRIDAYS, TODAY);

        expect(factors?.map((factor: CurveFactor) => factor.date)).toEqual(FRIDAYS);
        for (const factor of factors ?? []) {
            const expected: number = TEN_THOUSAND_MINOR / cdiAccrued(points, factor.date, TODAY);
            expect(Math.abs(Number(factor.factor) * TEN_THOUSAND_MINOR - expected)).toBeLessThanOrEqual(1);
            expect(factor.estimated).toBe(false);
        }
    });

    it('um prefixado dá o fator da taxa pelos dias úteis até hoje', () => {
        const points: SeriesPoint[] = varyingCdi('2025-01-02', '2025-02-10');
        const terms = makeTerms({ indexer: INDEXERS.prefixed, rateBps: 1200 });

        const factors: CurveFactor[] | null = curveFactorsOf(terms, seriesOf(points), FRIDAYS, TODAY);

        const first: CurveFactor | undefined = factors?.[0];
        const expected: number = 1 / annualRateFactor(1200, businessDaysBetween('2025-01-10', TODAY)).toNumber();
        expect(Math.abs(Number(first?.factor) - expected)).toBeLessThan(1e-9);
        expect(factors?.at(-1)?.factor).not.toBe('1.000000000000');
    });

    it('um IPCA+ com o mês de IPCA ausente sai como estimado', () => {
        const points: SeriesPoint[] = varyingCdi('2025-01-02', '2025-02-10');
        const terms = makeTerms({ indexer: INDEXERS.ipcaPlus, rateBps: 600 });

        const factors: CurveFactor[] | null = curveFactorsOf(
            terms,
            seriesOf(points, [{ date: '2024-11-01', value: '0.39' }]),
            FRIDAYS,
            TODAY
        );

        expect(factors).not.toBeNull();
        expect(factors?.every((factor: CurveFactor) => factor.estimated)).toBe(true);
    });

    it('sem índice para precificar, não há fator', () => {
        const terms = makeTerms({ indexer: INDEXERS.ipcaPlus, rateBps: 600 });

        expect(curveFactorsOf(terms, seriesOf(varyingCdi('2025-01-02', '2025-02-10')), FRIDAYS, TODAY)).toBeNull();
        expect(curveFactorsOf(makeTerms(), seriesOf(varyingCdi('2025-01-02', '2025-02-10')), [], TODAY)).toEqual([]);
    });
});
