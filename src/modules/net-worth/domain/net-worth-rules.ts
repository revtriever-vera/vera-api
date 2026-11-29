import { NetWorthDateInFutureError, NetWorthLimitReachedError, NetWorthValueNotPositiveError } from './net-worth.errors';
import {
    LONG_STALE_DAYS,
    MAX_ACTIVE_ITEMS_PER_COMPANY,
    NET_WORTH_KIND_LIST,
    NET_WORTH_KINDS,
    NET_WORTH_SIDES,
    NetWorthItem,
    NetWorthKind,
    NetWorthSide,
    NetWorthValue,
    SHORT_STALE_DAYS
} from './net-worth.types';

const DAY_MS: number = 86_400_000;

const DEBT_KINDS: ReadonlySet<NetWorthKind> = new Set<NetWorthKind>([
    NET_WORTH_KINDS.mortgage,
    NET_WORTH_KINDS.vehicleLoan,
    NET_WORTH_KINDS.personalLoan,
    NET_WORTH_KINDS.cardInstallments,
    NET_WORTH_KINDS.otherDebt
]);

const LONG_STALE_KINDS: ReadonlySet<NetWorthKind> = new Set<NetWorthKind>([
    NET_WORTH_KINDS.realEstate,
    NET_WORTH_KINDS.vehicle,
    NET_WORTH_KINDS.otherAsset
]);

const KIND_ORDER: ReadonlyMap<NetWorthKind, number> = new Map(
    NET_WORTH_KIND_LIST.map((kind: NetWorthKind, index: number): [NetWorthKind, number] => [kind, index])
);

export interface NetWorthTotals {
    readonly assetsMinor: number;
    readonly debtsMinor: number;
}

export function sideOf(kind: NetWorthKind): NetWorthSide {
    return DEBT_KINDS.has(kind) ? NET_WORTH_SIDES.debt : NET_WORTH_SIDES.asset;
}

export function staleAfterDays(kind: NetWorthKind): number {
    return LONG_STALE_KINDS.has(kind) ? LONG_STALE_DAYS : SHORT_STALE_DAYS;
}

export function daysBetween(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function latestValueOf(item: NetWorthItem): NetWorthValue | null {
    return item.values.at(-1) ?? null;
}

export function hasEndedBy(item: NetWorthItem, date: string): boolean {
    return item.endedOn !== null && item.endedOn <= date;
}

/** The value that counts on `date`: the last one informed up to that date, none before the first value or from `endedOn` on. */
export function valueOn(item: NetWorthItem, date: string): NetWorthValue | null {
    if (hasEndedBy(item, date)) {
        return null;
    }
    let found: NetWorthValue | null = null;
    for (const value of item.values) {
        if (value.valueDate > date) {
            break;
        }
        found = value;
    }
    return found;
}

export function isStale(item: NetWorthItem, today: string): boolean {
    const latest: NetWorthValue | null = latestValueOf(item);
    if (latest === null || hasEndedBy(item, today)) {
        return false;
    }
    return daysBetween(latest.valueDate, today) > staleAfterDays(item.kind);
}

export type CountedOn = (item: NetWorthItem, date: string) => number | null;

export function informedOn(item: NetWorthItem, date: string): number | null {
    return valueOn(item, date)?.valueMinor ?? null;
}

export function totalsOn(
    items: readonly NetWorthItem[],
    date: string,
    toBase: (minor: number) => number,
    countedOn: CountedOn
): NetWorthTotals {
    let assetsMinor: number = 0;
    let debtsMinor: number = 0;
    for (const item of items) {
        const counted: number | null = countedOn(item, date);
        const minor: number = counted === null ? 0 : toBase(counted);
        if (sideOf(item.kind) === NET_WORTH_SIDES.debt) {
            debtsMinor += minor;
            continue;
        }
        assetsMinor += minor;
    }
    return { assetsMinor, debtsMinor };
}

export function byKindOrder(left: NetWorthItem, right: NetWorthItem): number {
    const order: number = (KIND_ORDER.get(left.kind) ?? 0) - (KIND_ORDER.get(right.kind) ?? 0);
    return order === 0 ? left.createdAt.getTime() - right.createdAt.getTime() : order;
}

export function assertInformedValue(valueMinor: number, valueDate: string, today: string): void {
    if (valueMinor <= 0) {
        throw new NetWorthValueNotPositiveError();
    }
    assertNotFuture('valueDate', valueDate, today);
}

export function assertNotFuture(field: string, date: string, today: string): void {
    if (date > today) {
        throw new NetWorthDateInFutureError(field, date);
    }
}

export function assertRoomForActive(activeCount: number): void {
    if (activeCount >= MAX_ACTIVE_ITEMS_PER_COMPANY) {
        throw new NetWorthLimitReachedError(MAX_ACTIVE_ITEMS_PER_COMPANY);
    }
}
