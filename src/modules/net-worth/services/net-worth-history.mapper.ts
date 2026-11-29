import { monthOfDate } from '../../../shared/utils/month.util';
import { Holding, PortfolioSnapshot } from '../../portfolio/services/portfolio-snapshot.service';
import { MonthlyInvestments, MonthlyInvestmentsTotal } from '../../portfolio-watch/services/portfolio-evolution-reader.service';
import { changesBetween, firstDayOf, historyPointsOf, MonthInvestments, StopConversion } from '../domain/net-worth-history';
import { countedOnWith } from '../domain/net-worth-installments';
import { DebtLinks, NetWorthItem } from '../domain/net-worth.types';
import { NetWorthHistory, NetWorthHistoryCurrent, NetWorthOverview } from '../validation/net-worth.schemas';
import { BaseConversion, missingRateOf, toBaseOf } from './net-worth-view.mapper';

export interface NetWorthHistorySources {
    readonly today: string;
    readonly window: readonly string[];
    readonly items: readonly NetWorthItem[];
    readonly snapshot: PortfolioSnapshot;
    readonly overview: NetWorthOverview;
    readonly monthly: MonthlyInvestments;
    readonly conversions: ReadonlyMap<string, BaseConversion>;
    readonly links: DebtLinks;
}

export function stopConversionOf(conversion: BaseConversion): StopConversion {
    return { toBase: toBaseOf(conversion), missingRate: missingRateOf(conversion) };
}

export function usableMonthsOf(monthly: MonthlyInvestments, baseCurrency: string): Map<string, MonthInvestments> {
    return new Map<string, MonthInvestments>(
        monthly.months
            .filter((total: MonthlyInvestmentsTotal): boolean => total.currency === baseCurrency)
            .map((total: MonthlyInvestmentsTotal): [string, MonthInvestments] => [
                total.month,
                { totalMinor: total.totalMinor, estimated: total.estimated }
            ])
    );
}

function investmentsEstimatedToday(sources: NetWorthHistorySources): boolean {
    if (!sources.overview.investments.included) {
        return false;
    }
    return (
        sources.overview.investments.missingQuotes > 0 || sources.snapshot.holdings.some((holding: Holding): boolean => holding.estimated)
    );
}

function currentOf(sources: NetWorthHistorySources, conversion: BaseConversion): NetWorthHistoryCurrent {
    const { overview } = sources;
    const lastMonth: string = sources.window.at(-1) ?? monthOfDate(sources.today);
    return {
        asOf: overview.asOf,
        investmentsMinor: overview.investments.valueMinor,
        investmentsEstimated: investmentsEstimatedToday(sources),
        assetsMinor: overview.assetsMinor,
        debtsMinor: overview.debtsMinor,
        netMinor: overview.netMinor,
        missingRate: overview.missingRate,
        ...changesBetween(sources.items, firstDayOf(lastMonth), sources.today, toBaseOf(conversion))
    };
}

export function toHistory(sources: NetWorthHistorySources, todayConversion: BaseConversion): NetWorthHistory {
    const baseCurrency: string = sources.overview.baseCurrency;
    const conversionOf: (month: string) => StopConversion = (month: string): StopConversion =>
        stopConversionOf(sources.conversions.get(month) ?? { baseCurrency, brlPerUnit: null });
    return {
        baseCurrency,
        points: historyPointsOf({
            months: sources.window,
            items: sources.items,
            investments: usableMonthsOf(sources.monthly, baseCurrency),
            investmentsAlwaysZero: !sources.overview.investments.included || sources.monthly.empty,
            conversionOf,
            countedOn: countedOnWith(sources.links)
        }),
        current: currentOf(sources, todayConversion)
    };
}
