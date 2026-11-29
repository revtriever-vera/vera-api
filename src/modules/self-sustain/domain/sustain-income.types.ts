export const INCOME_WINDOW_MONTHS: number = 12;
export const INCOME_MIN_AVERAGE_MONTHS: number = 6;

export const INCOME_STATES = {
    ready: 'ready',
    shortHistory: 'short_history',
    noHistory: 'no_history'
} as const;

export type IncomeState = (typeof INCOME_STATES)[keyof typeof INCOME_STATES];

export const INCOME_MONTH_SOURCES = { operations: 'operations', ledger: 'ledger' } as const;

export type IncomeMonthSource = (typeof INCOME_MONTH_SOURCES)[keyof typeof INCOME_MONTH_SOURCES];

export interface SustainIncomeMonthInput {
    readonly month: string;
    readonly amountMinor: number;
    readonly source: IncomeMonthSource;
    readonly hasIncome: boolean;
    readonly excludedCount: number;
}

export interface SustainIncomeInput {
    readonly months: readonly SustainIncomeMonthInput[];
}

export interface SustainIncomeSpendingInput {
    readonly fixedAverageMinor: number | null;
    readonly groceriesAverageMinor: number | null;
}

export interface SustainIncomeSources {
    readonly operations: number;
    readonly ledger: number;
}

export interface SustainIncome {
    readonly state: IncomeState;
    readonly months: number;
    readonly fromMonth: string | null;
    readonly toMonth: string | null;
    readonly totalMinor: number | null;
    readonly monthlyAverageMinor: number | null;
    readonly fixedCoverageBps: number | null;
    readonly groceriesAverageMinor: number | null;
    readonly groceriesMonths: number | null;
    readonly excludedCount: number;
    readonly sources: SustainIncomeSources;
}
