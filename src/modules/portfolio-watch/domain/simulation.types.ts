import { ClassValue } from './evolution.types';
import { SimulationHolding } from './simulation-inputs';

export const SIMULATION_POINT_KINDS = { week: 'week', today: 'today' } as const;
export type SimulationPointKind = (typeof SIMULATION_POINT_KINDS)[keyof typeof SIMULATION_POINT_KINDS];

export const SIMULATION_STATUSES = { ready: 'ready', building: 'building' } as const;
export type SimulationStatus = (typeof SIMULATION_STATUSES)[keyof typeof SIMULATION_STATUSES];

export const SIMULATION_EXCLUSION_REASONS = {
    noFreeHistory: 'no_free_history',
    noPrice: 'no_price',
    noRate: 'no_rate',
    manualPrice: 'manual_price',
    corporateEvent: 'corporate_event'
} as const;
export type SimulationExclusionReason = (typeof SIMULATION_EXCLUSION_REASONS)[keyof typeof SIMULATION_EXCLUSION_REASONS];

export const SIMULATION_MIN_COVERAGE_BPS: number = 8000;
export const CORPORATE_EVENT_RATIO_JUMP: number = 0.3;

export interface SimulationClose {
    readonly assetId: string;
    readonly periodEnd: string;
    readonly price: string | null;
    readonly adjustedPrice: string | null;
    readonly currency: string;
    readonly missed: boolean;
}

export interface SimulationPair {
    readonly assetId: string;
    readonly periodEnd: string;
}

export interface SimulationFactor {
    readonly date: string;
    readonly factor: string;
    readonly estimated: boolean;
}

export type SimulationRates = ReadonlyMap<string, ReadonlyMap<string, string>>;

export interface SimulationSourceData {
    readonly weeks: readonly string[];
    readonly closes: readonly SimulationClose[];
    readonly pending: readonly SimulationPair[];
    readonly freeHistory: ReadonlySet<string>;
    readonly rates: SimulationRates;
    readonly factors: ReadonlyMap<string, readonly SimulationFactor[] | null>;
}

export interface SimulationInput {
    readonly today: string;
    readonly baseCurrency: string;
    readonly classIds: readonly string[];
    readonly holdings: readonly SimulationHolding[];
    readonly source: SimulationSourceData;
}

export interface SimulationPoint {
    readonly kind: SimulationPointKind;
    readonly date: string;
    readonly totalMinor: number;
    readonly byClass: ClassValue[];
    readonly estimated: boolean;
}

export interface SimulationExclusion {
    readonly key: string;
    readonly holdingKind: string;
    readonly valueMinor: number;
    readonly reason: SimulationExclusionReason;
}

export interface Simulation {
    readonly status: SimulationStatus;
    readonly fromDate: string;
    readonly toDate: string;
    readonly coverageBps: number;
    readonly points: SimulationPoint[];
    readonly excluded: SimulationExclusion[];
}
