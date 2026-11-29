import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { NetWorthInstallmentsNotAllowedError, NetWorthSeriesNotLinkableError } from './net-worth.errors';
import { CountedOn, daysBetween, sideOf, valueOn } from './net-worth-rules';
import {
    DebtEstimate,
    DebtLinks,
    ESTIMATE_MAX_AGE_DAYS,
    MAX_SUGGESTED_SERIES,
    NET_WORTH_KINDS,
    NET_WORTH_SIDES,
    NetWorthItem,
    NetWorthKind,
    NetWorthValue,
    SeriesCandidate,
    SeriesLink,
    UNLINKABLE_REASONS
} from './net-worth.types';

export const LINKABLE_STATUSES: ReadonlySet<string> = new Set<string>(['suggested', 'confirmed']);

export interface InstallmentFields {
    readonly installmentMinor?: number | null;
    readonly installmentsLeft?: number | null;
    readonly recurringSeriesId?: string | null;
}

export const NO_DEBT_LINKS: (today: string) => DebtLinks = (today: string): DebtLinks => ({
    today,
    series: new Map<string, SeriesLink>()
});

function isSet(value: unknown): boolean {
    return value !== undefined && value !== null;
}

export function canLinkSeries(kind: NetWorthKind): boolean {
    return sideOf(kind) === NET_WORTH_SIDES.debt && kind !== NET_WORTH_KINDS.cardInstallments;
}

export function assertInstallmentFields(kind: NetWorthKind, fields: InstallmentFields): void {
    if (sideOf(kind) === NET_WORTH_SIDES.asset) {
        const field: string | undefined = (['installmentMinor', 'installmentsLeft', 'recurringSeriesId'] as const).find(
            (name: keyof InstallmentFields): boolean => isSet(fields[name])
        );
        if (field !== undefined) {
            throw new NetWorthInstallmentsNotAllowedError(field, kind);
        }
        return;
    }
    if (isSet(fields.recurringSeriesId) && !canLinkSeries(kind)) {
        throw new NetWorthInstallmentsNotAllowedError('recurringSeriesId', kind);
    }
}

export function assertSeriesLinkable(seriesId: string, series: SeriesCandidate | null, linkedElsewhere: boolean): void {
    if (series === null) {
        throw new NetWorthSeriesNotLinkableError(seriesId, UNLINKABLE_REASONS.notFound);
    }
    if (!LINKABLE_STATUSES.has(series.status)) {
        throw new NetWorthSeriesNotLinkableError(seriesId, series.status);
    }
    if (linkedElsewhere) {
        throw new NetWorthSeriesNotLinkableError(seriesId, UNLINKABLE_REASONS.alreadyLinked);
    }
}

export function linkBrokenOf(item: NetWorthItem, links: DebtLinks): boolean {
    if (item.recurringSeriesId === null) {
        return false;
    }
    return links.series.get(item.recurringSeriesId)?.broken ?? true;
}

function activeLinkOf(item: NetWorthItem, links: DebtLinks): SeriesLink | null {
    if (item.recurringSeriesId === null || !canLinkSeries(item.kind)) {
        return null;
    }
    const link: SeriesLink | undefined = links.series.get(item.recurringSeriesId);
    return link === undefined || link.broken ? null : link;
}

function paidBetween(chargeDates: readonly string[], after: string, upTo: string): number {
    return chargeDates.filter((date: string): boolean => date > after && date <= upTo).length;
}

function proportionOf(informedMinor: number, leftNow: number, leftThen: number): number {
    return DecimalUtil.roundHalfUpToInteger(DecimalUtil.of(informedMinor).mul(leftNow).div(leftThen));
}

/**
 * The estimate of a debt on `date` from `value`: the charges of the linked series after the value date and up to `date`,
 * only while the value is at most 365 days old on `links.today` (the recurring module keeps 400 days of charges).
 */
export function estimateOf(item: NetWorthItem, value: NetWorthValue, date: string, links: DebtLinks): DebtEstimate {
    const informed: DebtEstimate = {
        informedMinor: value.valueMinor,
        estimatedMinor: null,
        paidInstallmentsSince: 0,
        installmentsLeftNow: value.installmentsLeft,
        linkBroken: linkBrokenOf(item, links)
    };
    const link: SeriesLink | null = activeLinkOf(item, links);
    if (link === null || daysBetween(value.valueDate, links.today) > ESTIMATE_MAX_AGE_DAYS) {
        return informed;
    }
    return withPaid(informed, value, paidBetween(link.chargeDates, value.valueDate, date));
}

function withPaid(informed: DebtEstimate, value: NetWorthValue, paid: number): DebtEstimate {
    if (value.installmentsLeft === null) {
        return { ...informed, paidInstallmentsSince: paid };
    }
    const leftNow: number = Math.max(0, value.installmentsLeft - paid);
    return {
        ...informed,
        paidInstallmentsSince: paid,
        installmentsLeftNow: leftNow,
        estimatedMinor: paid === 0 ? null : proportionOf(value.valueMinor, leftNow, value.installmentsLeft)
    };
}

/** The value of the item that enters the totals on `date`: the estimate when there is one, the informed value otherwise. */
export function countedMinorOn(item: NetWorthItem, date: string, links: DebtLinks): number | null {
    const value: NetWorthValue | null = valueOn(item, date);
    if (value === null) {
        return null;
    }
    return estimateOf(item, value, date, links).estimatedMinor ?? value.valueMinor;
}

export function countedOnWith(links: DebtLinks): CountedOn {
    return (item: NetWorthItem, date: string): number | null => countedMinorOn(item, date, links);
}

function distanceTo(installmentMinor: number): (left: SeriesCandidate, right: SeriesCandidate) => number {
    return (left: SeriesCandidate, right: SeriesCandidate): number =>
        Math.abs(left.typicalAmountMinor - installmentMinor) - Math.abs(right.typicalAmountMinor - installmentMinor) ||
        left.name.localeCompare(right.name);
}

export function suggestedSeriesOf(
    item: NetWorthItem,
    candidates: readonly SeriesCandidate[],
    takenSeriesIds: ReadonlySet<string>
): SeriesCandidate[] {
    const installmentMinor: number | null = item.installmentMinor;
    if (installmentMinor === null || item.recurringSeriesId !== null || !canLinkSeries(item.kind) || item.endedOn !== null) {
        return [];
    }
    return candidates
        .filter(
            (series: SeriesCandidate): boolean =>
                LINKABLE_STATUSES.has(series.status) &&
                !takenSeriesIds.has(series.id) &&
                series.minAmountMinor <= installmentMinor &&
                installmentMinor <= series.maxAmountMinor
        )
        .sort(distanceTo(installmentMinor))
        .slice(0, MAX_SUGGESTED_SERIES);
}
