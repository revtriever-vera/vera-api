import { Injectable } from '@nestjs/common';
import { ANY_HOLDER, HolderFilter } from '../../../shared/holder/holder-filter';
import { DateUtil } from '../../../shared/utils/date.util';
import { monthEndsBetween } from '../../../shared/utils/month.util';
import { CurveSeries, FixedIncomeValuation, VALUATION_STATUSES } from '../domain/curve/curve.types';
import { valueTitle } from '../domain/curve/value-title';
import { FixedIncomeTitleDomain } from '../domain/fixed-income-title.domain';
import { TitleNotFoundError } from '../domain/fixed-income.errors';
import { FixedIncomeTitle, TAX_REGIME_BY_KIND, TitleTerms, ValuedTitle } from '../domain/fixed-income.types';
import { IndexSeriesDomain } from '../domain/index-series.domain';
import { FixedIncomeLogService } from './fixed-income-log.service';
import { FixedIncomeMetricsService } from './fixed-income-metrics.service';

export type { FixedIncomeTitle, ValuedTitle };

export interface DatedValuation {
    readonly date: string;
    readonly valuation: FixedIncomeValuation;
}

export interface TitleHistory {
    readonly title: FixedIncomeTitle;
    readonly valuations: readonly DatedValuation[];
}

function closingsHeld(title: FixedIncomeTitle, lastDate: string): string[] {
    return monthEndsBetween(title.appliedAt, lastDate).filter((date: string): boolean => date < title.maturityDate);
}

@Injectable()
export class FixedIncomeValuationService {
    public constructor(
        private readonly titles: FixedIncomeTitleDomain,
        private readonly indexSeries: IndexSeriesDomain,
        private readonly logs: FixedIncomeLogService,
        private readonly metrics: FixedIncomeMetricsService
    ) {}

    public static referenceDate(asOf: Date): string {
        return DateUtil.localDateIn(DateUtil.BRAZIL_TIMEZONE, asOf);
    }

    public async valueAll(asOf: Date, filter: HolderFilter): Promise<ReadonlyArray<ValuedTitle>> {
        const titles: FixedIncomeTitle[] = await this.titles.listByHolder(filter);
        if (titles.length === 0) {
            return [];
        }
        return this.valueMany(titles, asOf);
    }

    public async realTitles(): Promise<FixedIncomeTitle[]> {
        return (await this.titles.listByHolder(ANY_HOLDER)).filter((title: FixedIncomeTitle): boolean => !title.isSample);
    }

    public async monthEndHistory(lastDate: string): Promise<TitleHistory[]> {
        const titles: FixedIncomeTitle[] = await this.realTitles();
        if (titles.length === 0) {
            return [];
        }
        const series: CurveSeries = await this.indexSeries.loadCurveSeries();
        return titles.map((title: FixedIncomeTitle): TitleHistory => ({
            title,
            valuations: closingsHeld(title, lastDate).map((date: string): DatedValuation => ({
                date,
                valuation: valueTitle(title, series, date)
            }))
        }));
    }

    public async valueOne(id: string, asOf: Date): Promise<ValuedTitle> {
        const title: FixedIncomeTitle | null = await this.titles.findById(id);
        if (title === null) {
            throw new TitleNotFoundError(id);
        }
        const [valued]: ValuedTitle[] = await this.valueMany([title], asOf);
        return valued as ValuedTitle;
    }

    public async valueTitleNow(title: FixedIncomeTitle, asOf: Date): Promise<FixedIncomeValuation> {
        const [valued]: ValuedTitle[] = await this.valueMany([title], asOf);
        return (valued as ValuedTitle).valuation;
    }

    public async preview(terms: TitleTerms, asOf: Date): Promise<FixedIncomeValuation> {
        const series: CurveSeries = await this.indexSeries.loadCurveSeries();
        return valueTitle({ ...terms, taxRegime: TAX_REGIME_BY_KIND[terms.kind] }, series, FixedIncomeValuationService.referenceDate(asOf));
    }

    private async valueMany(titles: readonly FixedIncomeTitle[], asOf: Date): Promise<ValuedTitle[]> {
        const series: CurveSeries = await this.indexSeries.loadCurveSeries();
        const reference: string = FixedIncomeValuationService.referenceDate(asOf);
        const valued: ValuedTitle[] = titles.map((title: FixedIncomeTitle): ValuedTitle => ({
            title,
            valuation: valueTitle(title, series, reference)
        }));
        this.report(
            valued.map((entry: ValuedTitle) => entry.valuation),
            series
        );
        return valued;
    }

    private report(valuations: readonly FixedIncomeValuation[], series: CurveSeries): void {
        const missing: number = valuations.filter(
            (valuation: FixedIncomeValuation) => valuation.status === VALUATION_STATUSES.indexDataMissing
        ).length;
        this.metrics.valuation(VALUATION_STATUSES.ok, valuations.length - missing);
        if (missing > 0) {
            this.metrics.valuation(VALUATION_STATUSES.indexDataMissing, missing);
            this.logs.valuationMissingData(missing, series.cdi.dates.at(-1) ?? null);
        }
    }
}
