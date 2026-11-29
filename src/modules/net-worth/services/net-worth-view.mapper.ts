import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { countedOnWith, estimateOf, linkBrokenOf, suggestedSeriesOf } from '../domain/net-worth-installments';
import { isStale, latestValueOf, NetWorthTotals, sideOf, totalsOn } from '../domain/net-worth-rules';
import { DebtEstimate, DebtLinks, NET_WORTH_ITEM_CURRENCY, NetWorthItem, NetWorthValue, SeriesCandidate } from '../domain/net-worth.types';
import { NetWorthItemDetail, NetWorthItemView, NetWorthOverview } from '../validation/net-worth.schemas';

type ItemView = NetWorthItemView;
type SuggestedSeriesView = ItemView['suggestedSeries'][number];
type InstallmentsView = Pick<
    ItemView,
    | 'informedMinor'
    | 'estimatedMinor'
    | 'estimated'
    | 'paidInstallmentsSince'
    | 'installmentsLeft'
    | 'installmentsLeftNow'
    | 'installmentMinor'
    | 'recurringSeriesId'
    | 'linkBroken'
    | 'suggestedSeries'
>;

export interface DebtContext {
    readonly links: DebtLinks;
    readonly candidates: readonly SeriesCandidate[];
    readonly takenSeriesIds: ReadonlySet<string>;
}

export function takenSeriesIdsOf(items: readonly NetWorthItem[]): Set<string> {
    const taken: Set<string> = new Set<string>();
    for (const item of items) {
        if (item.recurringSeriesId !== null) {
            taken.add(item.recurringSeriesId);
        }
    }
    return taken;
}

export interface BaseConversion {
    readonly baseCurrency: string;
    readonly brlPerUnit: string | null;
}

export interface InvestmentsTotal {
    readonly included: boolean;
    readonly valueMinor: number;
    readonly missingQuotes: number;
}

export function missingRateOf(conversion: BaseConversion): boolean {
    return (
        conversion.baseCurrency !== NET_WORTH_ITEM_CURRENCY &&
        (conversion.brlPerUnit === null || !DecimalUtil.of(conversion.brlPerUnit).gt(0))
    );
}

export function toBaseOf(conversion: BaseConversion): (brlMinor: number) => number {
    if (conversion.baseCurrency === NET_WORTH_ITEM_CURRENCY) {
        return (brlMinor: number): number => brlMinor;
    }
    if (missingRateOf(conversion)) {
        return (): number => 0;
    }
    const rate: string = conversion.brlPerUnit ?? '1';
    return (brlMinor: number): number => DecimalUtil.roundHalfUpToInteger(DecimalUtil.of(brlMinor).div(rate));
}

function estimateToday(item: NetWorthItem, latest: NetWorthValue | null, today: string, links: DebtLinks): DebtEstimate {
    if (latest === null) {
        return { informedMinor: 0, estimatedMinor: null, paidInstallmentsSince: 0, installmentsLeftNow: null, linkBroken: false };
    }
    return estimateOf(item, latest, today, links);
}

function toSuggestedView(series: SeriesCandidate): SuggestedSeriesView {
    return {
        id: series.id,
        name: series.name,
        status: series.status === 'confirmed' ? 'confirmed' : 'suggested',
        cadence: series.cadence,
        typicalAmountMinor: series.typicalAmountMinor,
        minAmountMinor: series.minAmountMinor,
        maxAmountMinor: series.maxAmountMinor
    };
}

function installmentsOf(item: NetWorthItem, latest: NetWorthValue | null, estimate: DebtEstimate, debts: DebtContext): InstallmentsView {
    return {
        informedMinor: estimate.informedMinor,
        estimatedMinor: estimate.estimatedMinor,
        estimated: estimate.estimatedMinor !== null,
        paidInstallmentsSince: estimate.paidInstallmentsSince,
        installmentsLeft: latest?.installmentsLeft ?? null,
        installmentsLeftNow: estimate.installmentsLeftNow,
        installmentMinor: item.installmentMinor,
        recurringSeriesId: item.recurringSeriesId,
        linkBroken: linkBrokenOf(item, debts.links),
        suggestedSeries: suggestedSeriesOf(item, debts.candidates, debts.takenSeriesIds).map(toSuggestedView)
    };
}

export function toItemView(item: NetWorthItem, today: string, toBase: (brlMinor: number) => number, debts: DebtContext): NetWorthItemView {
    const latest: NetWorthValue | null = latestValueOf(item);
    const nativeValueMinor: number = latest?.valueMinor ?? 0;
    const estimate: DebtEstimate = estimateToday(item, latest, today, debts.links);
    return {
        id: item.id,
        kind: item.kind,
        side: sideOf(item.kind),
        name: item.name,
        valueMinor: toBase(estimate.estimatedMinor ?? nativeValueMinor),
        nativeValueMinor,
        valueDate: latest?.valueDate ?? today,
        stale: isStale(item, today),
        endedOn: item.endedOn,
        holderUserId: item.holderUserId,
        ...installmentsOf(item, latest, estimate, debts)
    };
}

export function toItemDetail(
    item: NetWorthItem,
    today: string,
    toBase: (brlMinor: number) => number,
    debts: DebtContext
): NetWorthItemDetail {
    return {
        ...toItemView(item, today, toBase, debts),
        values: item.values.map((value: NetWorthValue) => ({
            valueDate: value.valueDate,
            valueMinor: value.valueMinor,
            installmentsLeft: value.installmentsLeft
        }))
    };
}

export function toOverview(
    items: readonly NetWorthItem[],
    investments: InvestmentsTotal,
    conversion: BaseConversion,
    today: string,
    debts: DebtContext
): NetWorthOverview {
    const toBase: (brlMinor: number) => number = toBaseOf(conversion);
    const totals: NetWorthTotals = totalsOn(items, today, toBase, countedOnWith(debts.links));
    return {
        baseCurrency: conversion.baseCurrency,
        asOf: today,
        netMinor: investments.valueMinor + totals.assetsMinor - totals.debtsMinor,
        assetsMinor: totals.assetsMinor,
        debtsMinor: totals.debtsMinor,
        investments,
        missingRate: missingRateOf(conversion),
        items: items.map((item: NetWorthItem): NetWorthItemView => toItemView(item, today, toBase, debts))
    };
}
