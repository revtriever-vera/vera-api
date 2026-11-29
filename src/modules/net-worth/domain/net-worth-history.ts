import { monthOfDate, monthsFromTo, shiftMonth } from '../../../shared/utils/month.util';
import { NetWorthHistoryMonthsOutOfRangeError } from './net-worth.errors';
import { byKindOrder, CountedOn, NetWorthTotals, sideOf, totalsOn, valueOn } from './net-worth-rules';
import { MAX_HISTORY_MONTHS, MIN_HISTORY_MONTHS, NetWorthItem, NetWorthKind, NetWorthSide, NetWorthValue } from './net-worth.types';

const FIRST_DAY_SUFFIX: string = '-01';

export type ToBase = (brlMinor: number) => number;

export interface MonthInvestments {
    readonly totalMinor: number;
    readonly estimated: boolean;
}

export interface StopConversion {
    readonly toBase: ToBase;
    readonly missingRate: boolean;
}

export interface NetWorthChange {
    readonly itemId: string;
    readonly kind: NetWorthKind;
    readonly side: NetWorthSide;
    readonly name: string | null;
    readonly valueMinor: number;
}

export interface NetWorthChanges {
    readonly added: NetWorthChange[];
    readonly ended: NetWorthChange[];
}

export interface NetWorthHistoryPoint extends NetWorthChanges {
    readonly month: string;
    readonly investmentsMinor: number | null;
    readonly investmentsEstimated: boolean;
    readonly assetsMinor: number;
    readonly debtsMinor: number;
    readonly netMinor: number | null;
    readonly missingRate: boolean;
}

export interface NetWorthHistoryInput {
    readonly months: readonly string[];
    readonly items: readonly NetWorthItem[];
    readonly investments: ReadonlyMap<string, MonthInvestments>;
    readonly investmentsAlwaysZero: boolean;
    readonly conversionOf: (month: string) => StopConversion;
    readonly countedOn: CountedOn;
}

export function firstDayOf(month: string): string {
    return `${month}${FIRST_DAY_SUFFIX}`;
}

export function assertHistoryMonths(months: number): void {
    if (months < MIN_HISTORY_MONTHS || months > MAX_HISTORY_MONTHS) {
        throw new NetWorthHistoryMonthsOutOfRangeError(months, MIN_HISTORY_MONTHS, MAX_HISTORY_MONTHS);
    }
}

/** The months whose opening (day 1) is before `today`, the last `months` of them, oldest first. */
export function historyWindowOf(today: string, months: number): string[] {
    const currentMonth: string = monthOfDate(today);
    const lastMonth: string = firstDayOf(currentMonth) < today ? currentMonth : shiftMonth(currentMonth, -1);
    return monthsFromTo(shiftMonth(lastMonth, 1 - months), lastMonth);
}

function changeOf(item: NetWorthItem, value: NetWorthValue, toBase: ToBase): NetWorthChange {
    return { itemId: item.id, kind: item.kind, side: sideOf(item.kind), name: item.name, valueMinor: toBase(value.valueMinor) };
}

/** Items that started counting (`added`) or stopped counting (`ended`) between two dates; `ended` carries the last value before leaving. */
export function changesBetween(items: readonly NetWorthItem[], previousDate: string, date: string, toBase: ToBase): NetWorthChanges {
    const added: NetWorthChange[] = [];
    const ended: NetWorthChange[] = [];
    for (const item of [...items].sort(byKindOrder)) {
        const before: NetWorthValue | null = valueOn(item, previousDate);
        const now: NetWorthValue | null = valueOn(item, date);
        if (before === null && now !== null) {
            added.push(changeOf(item, now, toBase));
        }
        if (before !== null && now === null) {
            ended.push(changeOf(item, before, toBase));
        }
    }
    return { added, ended };
}

function investmentsOf(input: NetWorthHistoryInput, month: string): MonthInvestments | null {
    if (input.investmentsAlwaysZero) {
        return { totalMinor: 0, estimated: false };
    }
    return input.investments.get(month) ?? null;
}

function pointOf(input: NetWorthHistoryInput, month: string): NetWorthHistoryPoint {
    const date: string = firstDayOf(month);
    const conversion: StopConversion = input.conversionOf(month);
    const totals: NetWorthTotals = totalsOn(input.items, date, conversion.toBase, input.countedOn);
    const investments: MonthInvestments | null = investmentsOf(input, month);
    const previousDate: string = firstDayOf(shiftMonth(month, -1));
    return {
        month,
        investmentsMinor: investments?.totalMinor ?? null,
        investmentsEstimated: investments?.estimated ?? false,
        assetsMinor: totals.assetsMinor,
        debtsMinor: totals.debtsMinor,
        netMinor: investments === null ? null : investments.totalMinor + totals.assetsMinor - totals.debtsMinor,
        missingRate: conversion.missingRate,
        ...changesBetween(input.items, previousDate, date, conversion.toBase)
    };
}

function somethingCounts(input: NetWorthHistoryInput, month: string): boolean {
    if (!input.investmentsAlwaysZero && input.investments.has(month)) {
        return true;
    }
    const date: string = firstDayOf(month);
    return input.items.some((item: NetWorthItem): boolean => valueOn(item, date) !== null);
}

/** One point per month of the window, from the first month in which an investments snapshot or an informed item counts. */
export function historyPointsOf(input: NetWorthHistoryInput): NetWorthHistoryPoint[] {
    const start: number = input.months.findIndex((month: string): boolean => somethingCounts(input, month));
    if (start < 0) {
        return [];
    }
    return input.months.slice(start).map((month: string): NetWorthHistoryPoint => pointOf(input, month));
}
