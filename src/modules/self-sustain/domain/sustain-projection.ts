import { Decimal, DecimalUtil } from '../../../shared/utils/decimal.util';
import { BPS_BASE, MONTHS_PER_YEAR, Sustain, SUSTAIN_STATES } from './sustain.types';
import {
    Contribution,
    DetectedContribution,
    PROJECTION_HORIZON_YEARS,
    PROJECTION_STATES,
    ProjectionInput,
    ProjectionResult,
    SustainProjection
} from './sustain-projection.types';

const BEYOND: ProjectionResult = { state: PROJECTION_STATES.beyondHorizon, months: null, year: null };
const ALREADY: ProjectionResult = { state: PROJECTION_STATES.already, months: 0, year: null };
const UNAVAILABLE: ProjectionResult = { state: PROJECTION_STATES.unavailable, months: null, year: null };

export function monthlyRateOf(rateBps: number): Decimal {
    return DecimalUtil.of(1)
        .add(DecimalUtil.of(rateBps).div(BPS_BASE))
        .pow(DecimalUtil.of(1).div(MONTHS_PER_YEAR))
        .sub(1);
}

export function yearOfMonthOffset(startMonth: string, months: number): number {
    const index: number = Number(startMonth.slice(0, 4)) * MONTHS_PER_YEAR + Number(startMonth.slice(5, 7)) - 1 + months;
    return Math.floor(index / MONTHS_PER_YEAR);
}

function growthNeeded(input: ProjectionInput, rate: Decimal): Decimal | null {
    const annuity: Decimal = DecimalUtil.of(input.contributionMinor).div(rate);
    const start: Decimal = annuity.add(input.netWorthMinor);
    if (start.lte(0)) {
        return null;
    }
    return annuity.add(input.targetMinor).div(start);
}

/**
 * Meses até o patrimônio alcançar o alvo, em dinheiro de hoje: P·(1+r)^n + A·((1+r)^n − 1)/r = alvo, com r = (1 + taxa anual)^(1/12) − 1,
 * resolvido em forma fechada: n = ln((alvo + A/r) ÷ (P + A/r)) ÷ ln(1+r), arredondado para cima. O ano é o do mês em que n cai,
 * contado a partir de `startMonth`; além de 50 anos não há ano.
 */
export function projectToTarget(input: ProjectionInput): ProjectionResult {
    if (input.netWorthMinor >= input.targetMinor) {
        return ALREADY;
    }
    const rate: Decimal = monthlyRateOf(input.rateBps);
    const growth: Decimal | null = growthNeeded(input, rate);
    if (growth === null) {
        return BEYOND;
    }
    const months: number = Math.max(1, growth.ln().div(rate.add(1).ln()).ceil().toNumber());
    if (months > PROJECTION_HORIZON_YEARS * MONTHS_PER_YEAR) {
        return BEYOND;
    }
    return { state: PROJECTION_STATES.ready, months, year: yearOfMonthOffset(input.startMonth, months) };
}

export interface ProjectionFacts {
    readonly sustain: Sustain;
    readonly startMonth: string;
    readonly contribution: Contribution | null;
    readonly detected: DetectedContribution | null;
    readonly informedMonthlyMinor: number | null;
}

function resultOf(facts: ProjectionFacts): ProjectionResult {
    const { sustain, contribution } = facts;
    if (sustain.state !== SUSTAIN_STATES.ready || sustain.coverage === null || sustain.portfolio === null || sustain.target === null) {
        return UNAVAILABLE;
    }
    if (sustain.coverage.totalBps >= BPS_BASE) {
        return ALREADY;
    }
    return projectToTarget({
        startMonth: facts.startMonth,
        netWorthMinor: sustain.portfolio.totalMinor,
        targetMinor: sustain.target.totalMinor,
        contributionMinor: contribution?.monthlyMinor ?? 0,
        rateBps: sustain.rateBps
    });
}

export function composeProjection(facts: ProjectionFacts): SustainProjection {
    const result: ProjectionResult = resultOf(facts);
    const available: boolean = result.state !== PROJECTION_STATES.unavailable;
    return {
        ...result,
        annualRateBps: facts.sustain.rateBps,
        horizonYears: PROJECTION_HORIZON_YEARS,
        startMonth: facts.startMonth,
        contribution: available ? facts.contribution : null,
        detected: available ? facts.detected : null,
        informedMonthlyMinor: facts.informedMonthlyMinor
    };
}
