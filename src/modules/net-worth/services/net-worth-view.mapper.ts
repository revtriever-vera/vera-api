import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { isStale, latestValueOf, NetWorthTotals, sideOf, totalsOn } from '../domain/net-worth-rules';
import { NET_WORTH_ITEM_CURRENCY, NetWorthItem, NetWorthValue } from '../domain/net-worth.types';
import { NetWorthItemDetail, NetWorthItemView, NetWorthOverview } from '../validation/net-worth.schemas';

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

export function toItemView(item: NetWorthItem, today: string, toBase: (brlMinor: number) => number): NetWorthItemView {
    const latest: NetWorthValue | null = latestValueOf(item);
    const nativeValueMinor: number = latest?.valueMinor ?? 0;
    return {
        id: item.id,
        kind: item.kind,
        side: sideOf(item.kind),
        name: item.name,
        valueMinor: toBase(nativeValueMinor),
        nativeValueMinor,
        valueDate: latest?.valueDate ?? today,
        stale: isStale(item, today),
        endedOn: item.endedOn,
        holderUserId: item.holderUserId
    };
}

export function toItemDetail(item: NetWorthItem, today: string, toBase: (brlMinor: number) => number): NetWorthItemDetail {
    return {
        ...toItemView(item, today, toBase),
        values: item.values.map((value: NetWorthValue) => ({ valueDate: value.valueDate, valueMinor: value.valueMinor }))
    };
}

export function toOverview(
    items: readonly NetWorthItem[],
    investments: InvestmentsTotal,
    conversion: BaseConversion,
    today: string
): NetWorthOverview {
    const toBase: (brlMinor: number) => number = toBaseOf(conversion);
    const totals: NetWorthTotals = totalsOn(items, today, toBase);
    return {
        baseCurrency: conversion.baseCurrency,
        asOf: today,
        netMinor: investments.valueMinor + totals.assetsMinor - totals.debtsMinor,
        assetsMinor: totals.assetsMinor,
        debtsMinor: totals.debtsMinor,
        investments,
        missingRate: missingRateOf(conversion),
        items: items.map((item: NetWorthItem): NetWorthItemView => toItemView(item, today, toBase))
    };
}
