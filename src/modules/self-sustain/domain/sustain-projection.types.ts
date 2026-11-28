export const PROJECTION_HORIZON_YEARS: number = 50;
export const MAX_MONTHLY_CONTRIBUTION_MINOR: number = 100_000_000;
export const OPERATIONS_WINDOW_MONTHS: number = 12;
export const MIN_OPERATIONS_HISTORY_MONTHS: number = 3;

export const CONTRIBUTION_OPERATION_KINDS = { buy: 'buy', sell: 'sell', income: 'income' } as const;

export const PROJECTION_STATES = {
    ready: 'ready',
    already: 'already',
    beyondHorizon: 'beyond_horizon',
    unavailable: 'unavailable'
} as const;

export type ProjectionState = (typeof PROJECTION_STATES)[keyof typeof PROJECTION_STATES];

export const CONTRIBUTION_SOURCES = {
    simulated: 'simulated',
    informed: 'informed',
    operations: 'operations',
    spendingTransfers: 'spending_transfers',
    none: 'none'
} as const;

export type ContributionSource = (typeof CONTRIBUTION_SOURCES)[keyof typeof CONTRIBUTION_SOURCES];

export type DetectedSource =
    | typeof CONTRIBUTION_SOURCES.operations
    | typeof CONTRIBUTION_SOURCES.spendingTransfers
    | typeof CONTRIBUTION_SOURCES.none;

export interface Contribution {
    readonly monthlyMinor: number;
    readonly source: ContributionSource;
    readonly months: number | null;
}

export interface DetectedContribution extends Contribution {
    readonly source: DetectedSource;
    readonly excludedCount: number;
}

export interface ContributionCandidate {
    readonly monthlyMinor: number;
    readonly months: number;
    readonly excludedCount: number;
}

export interface ProjectionInput {
    readonly startMonth: string;
    readonly netWorthMinor: number;
    readonly targetMinor: number;
    readonly contributionMinor: number;
    readonly rateBps: number;
}

export interface ProjectionResult {
    readonly state: ProjectionState;
    readonly months: number | null;
    readonly year: number | null;
}

export interface SustainProjection extends ProjectionResult {
    readonly annualRateBps: number;
    readonly horizonYears: number;
    readonly startMonth: string;
    readonly contribution: Contribution | null;
    readonly detected: DetectedContribution | null;
    readonly informedMonthlyMinor: number | null;
}

export interface ContributionOperation {
    readonly kind: string;
    readonly grossMinor: number;
    readonly feesMinor: number;
    readonly withheldTaxMinor: number | null;
    readonly currency: string;
    readonly grossBrlMinor: number | null;
    readonly appliedToPosition: boolean;
}

export interface CategoryMonthNet {
    readonly month: string;
    readonly categoryId: string | null;
    readonly netMinor: number;
}
