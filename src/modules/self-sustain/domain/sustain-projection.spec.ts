import { describe, expect, it } from 'vitest';
import { computeSustain } from './sustain-calculator';
import { composeProjection, monthlyRateOf, projectToTarget, yearOfMonthOffset } from './sustain-projection';
import { CONTRIBUTION_SOURCES, DetectedContribution, ProjectionInput } from './sustain-projection.types';
import { Sustain, SUSTAIN_RATE_BPS } from './sustain.types';

function input(overrides: Partial<ProjectionInput> = {}): ProjectionInput {
    return {
        startMonth: '2026-11',
        netWorthMinor: 37_200_000,
        targetMinor: 207_000_000,
        contributionMinor: 150_000,
        rateBps: SUSTAIN_RATE_BPS,
        ...overrides
    };
}

function monthByMonth(projection: ProjectionInput): number {
    const rate: number = monthlyRateOf(projection.rateBps).toNumber();
    let balance: number = projection.netWorthMinor;
    let months: number = 0;
    while (balance < projection.targetMinor && months < 1000) {
        balance = balance * (1 + rate) + projection.contributionMinor;
        months += 1;
    }
    return months;
}

function sustainOf(totalMinor: number, averageMinor: number = 690_000): Sustain {
    return computeSustain({
        baseCurrency: 'BRL',
        portfolio: { totalMinor, asOf: '2026-11-28', empty: false, missingQuotes: 0, hasSample: false },
        spending: {
            months: ['2026-08', '2026-09', '2026-10'],
            averageMinor,
            fixedAverageMinor: 400_000,
            groceriesAverageMinor: null,
            currentMonth: '2026-11',
            latestMonthWithData: '2026-11',
            hasSample: false
        },
        rateBps: SUSTAIN_RATE_BPS,
        income: null
    });
}

const DETECTED: DetectedContribution = { monthlyMinor: 150_000, source: CONTRIBUTION_SOURCES.operations, months: 12, excludedCount: 0 };

describe('projectToTarget', () => {
    it('R$ 372.000, gasto de R$ 6.900 e aporte de R$ 1.500 em novembro de 2026: cobre 100% em 2055', () => {
        const result = projectToTarget(input());

        expect(result).toEqual({ state: 'ready', months: 341, year: 2055 });
    });

    it('a fórmula fechada bate com a conta mês a mês', () => {
        const cases: ProjectionInput[] = [
            input(),
            input({ contributionMinor: 0 }),
            input({ contributionMinor: 1_000_000 }),
            input({ netWorthMinor: 1, contributionMinor: 300_000 }),
            input({ netWorthMinor: 200_000_000, contributionMinor: 0 })
        ];

        for (const projection of cases) {
            expect(projectToTarget(projection).months).toBe(monthByMonth(projection));
        }
    });

    it('a taxa mensal é a composta da anual, não 4% ÷ 12', () => {
        const monthly: number = monthlyRateOf(400).toNumber();

        expect(monthly).toBeCloseTo(0.0032737, 7);
        expect(monthly).toBeLessThan(0.04 / 12);
    });

    it('sem aporte: o patrimônio só rende e o ano sai da mesma fórmula', () => {
        const result = projectToTarget(input({ contributionMinor: 0 }));

        expect(result.state).toBe('ready');
        expect(result.year).toBe(yearOfMonthOffset('2026-11', result.months ?? 0));
        expect(result.months).toBe(monthByMonth(input({ contributionMinor: 0 })));
    });

    it('passa de 50 anos: beyond_horizon, sem ano e sem meses', () => {
        const result = projectToTarget(input({ netWorthMinor: 100_000, contributionMinor: 1_000 }));

        expect(result).toEqual({ state: 'beyond_horizon', months: null, year: null });
    });

    it('patrimônio zero e aporte zero: beyond_horizon', () => {
        expect(projectToTarget(input({ netWorthMinor: 0, contributionMinor: 0 })).state).toBe('beyond_horizon');
    });

    it('exatamente 600 meses ainda tem ano', () => {
        const rate: number = monthlyRateOf(400).toNumber();
        const target: number = Math.floor(1_000_000 * (1 + rate) ** 600);

        expect(projectToTarget(input({ netWorthMinor: 1_000_000, targetMinor: target, contributionMinor: 0 }))).toEqual({
            state: 'ready',
            months: 600,
            year: 2076
        });
    });

    it('patrimônio já no alvo: already', () => {
        expect(projectToTarget(input({ netWorthMinor: 207_000_000 }))).toEqual({ state: 'already', months: 0, year: null });
    });
});

describe('yearOfMonthOffset', () => {
    it('conta o mês de partida como zero e vira o ano em janeiro', () => {
        expect(yearOfMonthOffset('2026-11', 1)).toBe(2026);
        expect(yearOfMonthOffset('2026-11', 2)).toBe(2027);
        expect(yearOfMonthOffset('2026-12', 1)).toBe(2027);
    });
});

describe('composeProjection', () => {
    it('ready: ano, aporte usado, detectado e informado', () => {
        const contribution = { monthlyMinor: 150_000, source: CONTRIBUTION_SOURCES.operations, months: 12 };

        const result = composeProjection({
            sustain: sustainOf(37_200_000),
            startMonth: '2026-11',
            contribution,
            detected: DETECTED,
            informedMonthlyMinor: null
        });

        expect(result).toEqual({
            state: 'ready',
            months: 341,
            year: 2055,
            annualRateBps: 400,
            horizonYears: 50,
            startMonth: '2026-11',
            contribution,
            detected: DETECTED,
            informedMonthlyMinor: null
        });
    });

    it('cobertura de 100% ou mais: already', () => {
        const result = composeProjection({
            sustain: sustainOf(207_000_000),
            startMonth: '2026-11',
            contribution: null,
            detected: DETECTED,
            informedMonthlyMinor: 50_000
        });

        expect(result.state).toBe('already');
        expect(result.year).toBeNull();
        expect(result.months).toBe(0);
    });

    it('sustento sem ready: unavailable, sem aporte nem detectado, com o informado', () => {
        const result = composeProjection({
            sustain: sustainOf(37_200_000, 0),
            startMonth: '2026-11',
            contribution: { monthlyMinor: 1, source: CONTRIBUTION_SOURCES.informed, months: null },
            detected: DETECTED,
            informedMonthlyMinor: 50_000
        });

        expect(result).toMatchObject({ state: 'unavailable', year: null, months: null, contribution: null, detected: null });
        expect(result.informedMonthlyMinor).toBe(50_000);
    });

    it('sem aporte nenhum usa zero', () => {
        const result = composeProjection({
            sustain: sustainOf(37_200_000),
            startMonth: '2026-11',
            contribution: null,
            detected: null,
            informedMonthlyMinor: null
        });

        expect(result.months).toBe(projectToTarget(input({ contributionMinor: 0 })).months);
    });
});
