import { SustainIncome, SustainIncomeInput } from './sustain-income.types';

export const SUSTAIN_RATE_BPS: number = 400;
export const SUSTAIN_CURRENCY = 'BRL' as const;
export const BPS_BASE: number = 10_000;
export const MONTHS_PER_YEAR: number = 12;

export const SUSTAIN_STATES = {
    unsupportedCurrency: 'unsupported_currency',
    needsSpendingModule: 'needs_spending_module',
    needsPortfolioModule: 'needs_portfolio_module',
    needsPortfolioData: 'needs_portfolio_data',
    needsSpendingData: 'needs_spending_data',
    needsClosedMonth: 'needs_closed_month',
    ready: 'ready'
} as const;

export type SustainState = (typeof SUSTAIN_STATES)[keyof typeof SUSTAIN_STATES];

export interface SustainPortfolioInput {
    readonly totalMinor: number;
    readonly asOf: string;
    readonly empty: boolean;
    readonly missingQuotes: number;
    readonly hasSample: boolean;
}

export interface SustainSpendingInput {
    readonly months: readonly string[];
    readonly averageMinor: number | null;
    readonly fixedAverageMinor: number | null;
    readonly currentMonth: string;
    readonly latestMonthWithData: string | null;
    readonly hasSample: boolean;
    readonly groceriesAverageMinor: number | null;
}

export interface SustainInput {
    readonly baseCurrency: string;
    readonly portfolio: SustainPortfolioInput | null;
    readonly spending: SustainSpendingInput | null;
    readonly rateBps: number;
    readonly income: SustainIncomeInput | null;
}

export interface SustainPortfolio {
    readonly totalMinor: number;
    readonly asOf: string;
    readonly missingQuotes: number;
    readonly hasSample: boolean;
}

export interface SustainSpending {
    readonly averageMinor: number | null;
    readonly fixedAverageMinor: number | null;
    readonly months: readonly string[];
    readonly hasSample: boolean;
    readonly availableOn: string | null;
}

export interface SustainCoverage {
    readonly totalBps: number;
    readonly fixedBps: number | null;
}

export interface SustainTarget {
    readonly totalMinor: number;
    readonly remainingMinor: number | null;
}

export interface Sustain {
    readonly state: SustainState;
    readonly rateBps: number;
    readonly currency: typeof SUSTAIN_CURRENCY;
    readonly portfolio: SustainPortfolio | null;
    readonly sustainable: { readonly monthlyMinor: number } | null;
    readonly spending: SustainSpending | null;
    readonly coverage: SustainCoverage | null;
    readonly target: SustainTarget | null;
    readonly income: SustainIncome | null;
}
