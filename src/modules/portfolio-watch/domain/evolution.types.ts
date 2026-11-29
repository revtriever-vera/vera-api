import { PriceQuality } from './portfolio-watch.types';

export const EVOLUTION_POINT_KINDS = { month: 'month', today: 'today' } as const;
export type EvolutionPointKind = (typeof EVOLUTION_POINT_KINDS)[keyof typeof EVOLUTION_POINT_KINDS];

export const EVOLUTION_STATUSES = { ready: 'ready', building: 'building', empty: 'empty' } as const;
export type EvolutionStatus = (typeof EVOLUTION_STATUSES)[keyof typeof EVOLUTION_STATUSES];

export const EVOLUTION_LEDGER_FROM: string = '2000-01-01';

export interface StopHolding {
    readonly key: string;
    readonly classId: string | null;
    readonly valueMinor: number;
    readonly quality: PriceQuality;
    readonly notClosing: boolean;
}

export interface EvolutionStop {
    readonly kind: EvolutionPointKind;
    readonly month: string | null;
    readonly date: string;
    readonly holdings: readonly StopHolding[];
}

export interface EvolutionFlow {
    readonly key: string;
    readonly classId: string | null;
    readonly date: string;
    readonly baseMinor: number | null;
    readonly nativeMinor: number;
    readonly currency: string;
}

export interface EvolutionIncome {
    readonly key: string;
    readonly date: string;
    readonly amountMinor: number;
    readonly fromLedger: boolean;
}

export interface DatedLedgerEntry {
    readonly assetId: string;
    readonly amountMinor: number;
    readonly currency: string;
    readonly paymentDate: string;
}

export interface CashOperationRow {
    readonly assetId: string;
    readonly holderUserId: string | null;
    readonly kind: string;
    readonly tradeDate: string;
    readonly settlementDate: string | null;
    readonly quantity: string;
    readonly grossMinor: number;
    readonly feesMinor: number;
    readonly withheldTaxMinor: number | null;
    readonly currency: string;
    readonly grossBrlMinor: number | null;
    readonly appliedToPosition: boolean;
}

export interface EvolutionTitleRow {
    readonly titleId: string;
    readonly currency: string;
    readonly appliedMinor: number;
    readonly appliedAt: string;
    readonly maturityDate: string;
}

export interface RatePair {
    readonly currency: string;
    readonly date: string;
}

export type RateLookup = (currency: string, date: string) => string | null;

export type ClassResolver = (key: string, fallback: string | null) => string | null;

export interface ClassValue {
    readonly classId: string | null;
    readonly valueMinor: number;
    readonly shareBps: number;
}

export interface ClassContribution {
    readonly classId: string | null;
    readonly contributionMinor: number;
}

export interface PointQuality {
    readonly estimatedShareBps: number;
    readonly missingCount: number;
    readonly notClosingCount: number;
}

export interface EvolutionPoint {
    readonly kind: EvolutionPointKind;
    readonly month: string | null;
    readonly date: string;
    readonly totalMinor: number;
    readonly byClass: ClassValue[];
    readonly contributionMinor: number;
    readonly contributionByClass: ClassContribution[];
    readonly appreciationMinor: number;
    readonly incomeMinor: number;
    readonly quality: PointQuality;
}

export interface EvolutionPeriod {
    readonly fromDate: string;
    readonly toDate: string;
    readonly startMinor: number;
    readonly endMinor: number;
    readonly contributionMinor: number;
    readonly appreciationMinor: number;
    readonly incomeMinor: number;
    readonly contributionByClass: ClassContribution[];
}

export interface RankingEntry {
    readonly classId: string | null;
    readonly startMinor: number;
    readonly endMinor: number;
    readonly variationMinor: number;
    readonly contributionMinor: number;
    readonly appreciationMinor: number;
    readonly startShareBps: number;
    readonly endShareBps: number;
}

export interface FirstContribution {
    readonly month: string;
    readonly totalMinor: number;
}

export interface SeriesInput {
    readonly baseCurrency: string;
    readonly classIds: readonly (string | null)[];
    readonly stops: readonly EvolutionStop[];
    readonly flowsByStop: ReadonlyMap<number, readonly EvolutionFlow[]>;
    readonly incomesByStop: ReadonlyMap<number, readonly EvolutionIncome[]>;
    readonly rateOf: RateLookup;
}

export interface MonthWindow {
    readonly from: string | null;
    readonly to: string | null;
    readonly currentMonth: string;
}
