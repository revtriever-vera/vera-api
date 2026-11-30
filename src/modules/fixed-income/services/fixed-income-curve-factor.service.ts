import { Injectable } from '@nestjs/common';
import { CurveSeries } from '../domain/curve/curve.types';
import { CurveFactor, curveFactorsOf } from '../domain/curve/curve-factors';
import { FixedIncomeTitleDomain } from '../domain/fixed-income-title.domain';
import { FixedIncomeTitle } from '../domain/fixed-income.types';
import { IndexSeriesDomain } from '../domain/index-series.domain';

export type { CurveFactor };

export type TitleCurveFactors = ReadonlyMap<string, readonly CurveFactor[] | null>;

@Injectable()
export class FixedIncomeCurveFactorService {
    public constructor(
        private readonly titles: FixedIncomeTitleDomain,
        private readonly indexSeries: IndexSeriesDomain
    ) {}

    public async factorsOf(titleIds: readonly string[], dates: readonly string[], today: string): Promise<TitleCurveFactors> {
        if (titleIds.length === 0) {
            return new Map<string, readonly CurveFactor[] | null>();
        }
        const wanted: ReadonlySet<string> = new Set<string>(titleIds);
        const titles: FixedIncomeTitle[] = (await this.titles.listReal()).filter((title: FixedIncomeTitle): boolean =>
            wanted.has(title.id)
        );
        const series: CurveSeries = await this.indexSeries.loadCurveSeries();
        return new Map<string, readonly CurveFactor[] | null>(
            titles.map((title: FixedIncomeTitle): [string, readonly CurveFactor[] | null] => [
                title.id,
                curveFactorsOf(title, series, dates, today)
            ])
        );
    }
}
