import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { computeIncome } from './sustain-income';
import {
    BPS_BASE,
    MONTHS_PER_YEAR,
    Sustain,
    SUSTAIN_CURRENCY,
    SUSTAIN_STATES,
    SustainCoverage,
    SustainInput,
    SustainPortfolio,
    SustainPortfolioInput,
    SustainSpending,
    SustainSpendingInput,
    SustainState,
    SustainTarget
} from './sustain.types';

function usableAverage(spending: SustainSpendingInput): number | null {
    return spending.averageMinor !== null && spending.averageMinor > 0 ? spending.averageMinor : null;
}

function firstDayOfNextMonth(month: string): string {
    const next: Date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1));
    return next.toISOString().slice(0, 10);
}

function waitsForClosedMonth(spending: SustainSpendingInput): boolean {
    return spending.months.length === 0 && spending.latestMonthWithData === spending.currentMonth;
}

function dataStateOf(portfolio: SustainPortfolioInput, spending: SustainSpendingInput): SustainState {
    if (portfolio.empty) {
        return SUSTAIN_STATES.needsPortfolioData;
    }
    if (waitsForClosedMonth(spending)) {
        return SUSTAIN_STATES.needsClosedMonth;
    }
    return usableAverage(spending) === null ? SUSTAIN_STATES.needsSpendingData : SUSTAIN_STATES.ready;
}

export function sustainStateOf(input: SustainInput): SustainState {
    if (input.baseCurrency !== SUSTAIN_CURRENCY) {
        return SUSTAIN_STATES.unsupportedCurrency;
    }
    if (input.spending === null) {
        return SUSTAIN_STATES.needsSpendingModule;
    }
    if (input.portfolio === null) {
        return SUSTAIN_STATES.needsPortfolioModule;
    }
    return dataStateOf(input.portfolio, input.spending);
}

export function sustainableMonthlyMinor(totalMinor: number, rateBps: number): number {
    const monthly: number = DecimalUtil.of(totalMinor)
        .mul(rateBps)
        .div(BPS_BASE * MONTHS_PER_YEAR)
        .floor()
        .toNumber();
    return Math.max(0, monthly);
}

export function targetTotalMinor(averageMinor: number, rateBps: number): number {
    return DecimalUtil.of(averageMinor)
        .mul(MONTHS_PER_YEAR * BPS_BASE)
        .div(rateBps)
        .ceil()
        .toNumber();
}

export function coverageBps(monthlyMinor: number, spentMinor: number): number {
    return DecimalUtil.of(monthlyMinor).mul(BPS_BASE).div(spentMinor).floor().toNumber();
}

function portfolioOf(portfolio: SustainPortfolioInput | null): SustainPortfolio | null {
    if (portfolio === null) {
        return null;
    }
    return {
        totalMinor: portfolio.empty ? 0 : portfolio.totalMinor,
        asOf: portfolio.asOf,
        missingQuotes: portfolio.missingQuotes,
        hasSample: portfolio.hasSample
    };
}

function spendingOf(spending: SustainSpendingInput | null): SustainSpending | null {
    if (spending === null) {
        return null;
    }
    return {
        averageMinor: spending.averageMinor,
        fixedAverageMinor: spending.fixedAverageMinor,
        months: spending.months,
        hasSample: spending.hasSample,
        availableOn: waitsForClosedMonth(spending) ? firstDayOfNextMonth(spending.currentMonth) : null
    };
}

function targetOf(input: SustainInput, portfolio: SustainPortfolio | null): SustainTarget | null {
    const average: number | null = input.spending === null ? null : usableAverage(input.spending);
    if (average === null) {
        return null;
    }
    const totalMinor: number = targetTotalMinor(average, input.rateBps);
    return { totalMinor, remainingMinor: portfolio === null ? null : Math.max(0, totalMinor - portfolio.totalMinor) };
}

function coverageOf(monthlyMinor: number, spending: SustainSpendingInput): SustainCoverage {
    const fixed: number | null = spending.fixedAverageMinor !== null && spending.fixedAverageMinor > 0 ? spending.fixedAverageMinor : null;
    return {
        totalBps: coverageBps(monthlyMinor, spending.averageMinor ?? 0),
        fixedBps: fixed === null ? null : coverageBps(monthlyMinor, fixed)
    };
}

function monthlyOf(input: SustainInput): number | null {
    return input.portfolio === null || input.portfolio.empty ? null : sustainableMonthlyMinor(input.portfolio.totalMinor, input.rateBps);
}

const UNSUPPORTED: Omit<Sustain, 'rateBps'> = {
    state: SUSTAIN_STATES.unsupportedCurrency,
    currency: SUSTAIN_CURRENCY,
    portfolio: null,
    sustainable: null,
    spending: null,
    coverage: null,
    target: null,
    income: null
};

/**
 * Quanto dos gastos o patrimônio sustenta pela regra da retirada: renda por mês = patrimônio × taxa ÷ 12 (para baixo), cobertura =
 * renda ÷ gasto médio (para baixo, em pontos-base), alvo = gasto médio × 12 ÷ taxa (para cima). Cada bloco vem preenchido quando o
 * lado dele existe; a cobertura só no estado `ready`.
 */
export function computeSustain(input: SustainInput): Sustain {
    const state: SustainState = sustainStateOf(input);
    if (state === SUSTAIN_STATES.unsupportedCurrency) {
        return { ...UNSUPPORTED, rateBps: input.rateBps };
    }
    const portfolio: SustainPortfolio | null = portfolioOf(input.portfolio);
    const monthlyMinor: number | null = monthlyOf(input);
    return {
        state,
        rateBps: input.rateBps,
        currency: SUSTAIN_CURRENCY,
        portfolio,
        sustainable: monthlyMinor === null ? null : { monthlyMinor },
        spending: spendingOf(input.spending),
        coverage:
            state === SUSTAIN_STATES.ready && monthlyMinor !== null && input.spending !== null
                ? coverageOf(monthlyMinor, input.spending)
                : null,
        target: targetOf(input, portfolio),
        income: input.income === null ? null : computeIncome(input.income, input.spending)
    };
}
