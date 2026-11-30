import { Holding } from '../../portfolio/services/portfolio-snapshot.service';

export const SIMULATION_WEEKS: number = 12;
export const SIMULATION_MIN_REAL_MONTHS: number = 3;
export const SIMULATION_PRICES_DELAY_MS: number = 15_000;

const POSITION_KIND: string = 'position';
const FIXED_INCOME_KIND: string = 'fixed_income';
const MANUAL_SOURCE: string = 'manual';
const BASE_CURRENCY: string = 'BRL';

export type SimulationHolding = Pick<
    Holding,
    | 'kind'
    | 'id'
    | 'assetId'
    | 'classId'
    | 'valueMinor'
    | 'valueSource'
    | 'quantity'
    | 'nativeCurrency'
    | 'nativeValueMinor'
    | 'estimated'
    | 'isSample'
    | 'isZeroQuantity'
    | 'matured'
>;

export function isSimulationEligible(hasImportedOperations: boolean, realMonths: number): boolean {
    return !hasImportedOperations && realMonths < SIMULATION_MIN_REAL_MONTHS;
}

export function isSimulatedHolding(holding: SimulationHolding): boolean {
    return !holding.isSample && !holding.isZeroQuantity && !holding.matured && holding.valueMinor > 0;
}

export function isPricedPosition(holding: SimulationHolding): boolean {
    return holding.kind === POSITION_KIND && holding.assetId !== null && holding.valueSource !== MANUAL_SOURCE;
}

export function isFixedIncomeTitle(holding: SimulationHolding): boolean {
    return holding.kind === FIXED_INCOME_KIND;
}

export function simulatedAssetIdsOf(holdings: readonly SimulationHolding[]): string[] {
    const ids: Set<string> = new Set<string>();
    for (const holding of holdings) {
        if (isSimulatedHolding(holding) && isPricedPosition(holding) && holding.assetId !== null) {
            ids.add(holding.assetId);
        }
    }
    return [...ids];
}

export function simulationCurrenciesOf(holdings: readonly SimulationHolding[], baseCurrency: string): string[] {
    const currencies: Set<string> = new Set<string>([baseCurrency]);
    for (const holding of holdings) {
        if (isSimulatedHolding(holding)) {
            currencies.add(holding.nativeCurrency);
        }
    }
    currencies.delete(BASE_CURRENCY);
    return [...currencies];
}
