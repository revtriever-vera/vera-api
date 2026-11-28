export interface HoldingsChangedPayload {
    readonly companyId: string;
}

export const HOLDINGS_CHANGED_SOURCES = {
    positions: 'positions',
    fixedIncome: 'fixed_income'
} as const;

export type HoldingsChangedSource = (typeof HOLDINGS_CHANGED_SOURCES)[keyof typeof HOLDINGS_CHANGED_SOURCES];
