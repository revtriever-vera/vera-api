import { Decimal, DecimalUtil } from '../../../../shared/utils/decimal.util';
import { CurveSeries, CurveTerms, FixedIncomeValuation, VALUATION_STATUSES } from './curve.types';
import { valueTitle } from './value-title';

const SYNTHETIC_APPLIED_MINOR: number = 1_000_000_000_000;
const FACTOR_DECIMALS: number = 12;

export interface CurveFactor {
    readonly date: string;
    readonly factor: string;
    readonly estimated: boolean;
}

function syntheticOf(terms: CurveTerms, firstDate: string): CurveTerms {
    return { ...terms, appliedAt: firstDate, appliedMinor: SYNTHETIC_APPLIED_MINOR };
}

function isPriced(valuation: FixedIncomeValuation): boolean {
    return valuation.status === VALUATION_STATUSES.ok;
}

export function curveFactorsOf(terms: CurveTerms, series: CurveSeries, dates: readonly string[], today: string): CurveFactor[] | null {
    const ordered: string[] = [...dates].sort((left: string, right: string): number => left.localeCompare(right));
    const first: string | undefined = ordered[0];
    if (first === undefined) {
        return [];
    }
    const synthetic: CurveTerms = syntheticOf(terms, first);
    const current: FixedIncomeValuation = valueTitle(synthetic, series, today);
    const valuations: FixedIncomeValuation[] = ordered.map((date: string): FixedIncomeValuation => valueTitle(synthetic, series, date));
    if (!isPriced(current) || current.valueMinor <= 0 || !valuations.every(isPriced)) {
        return null;
    }
    const todayValue: Decimal = DecimalUtil.of(current.valueMinor);
    return valuations.map((valuation: FixedIncomeValuation, index: number): CurveFactor => ({
        date: ordered[index] ?? first,
        factor: DecimalUtil.of(valuation.valueMinor).div(todayValue).toFixed(FACTOR_DECIMALS),
        estimated: valuation.estimated || current.estimated
    }));
}
