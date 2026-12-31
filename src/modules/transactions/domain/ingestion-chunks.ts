import { dayNumber } from './calendar';
import { compareByDateAndExternalId } from './transaction-preparer';
import { MAX_CROSS_SOURCE_DAYS, PreparedTransaction } from './transactions.types';

const INTERACTION_SPAN_DAYS: number = MAX_CROSS_SOURCE_DAYS * 2;

function compareByAmountAndDate(left: PreparedTransaction, right: PreparedTransaction): number {
    if (left.amountMinor !== right.amountMinor) {
        return left.amountMinor - right.amountMinor;
    }
    return compareByDateAndExternalId(left, right);
}

function multiDayAmounts(items: readonly PreparedTransaction[]): Set<number> {
    const firstDate: Map<number, string> = new Map<number, string>();
    const multiDay: Set<number> = new Set<number>();
    for (const item of items) {
        const seen: string | undefined = firstDate.get(item.amountMinor);
        if (seen === undefined) {
            firstDate.set(item.amountMinor, item.date);
            continue;
        }
        if (seen !== item.date) {
            multiDay.add(item.amountMinor);
        }
    }
    return multiDay;
}

function canSplit(prev: PreparedTransaction, next: PreparedTransaction, multiDay: ReadonlySet<number>): boolean {
    if (prev.amountMinor !== next.amountMinor || !multiDay.has(prev.amountMinor)) {
        return true;
    }
    return dayNumber(next.date) - dayNumber(prev.date) > INTERACTION_SPAN_DAYS;
}

export function chunkForIngestion(items: readonly PreparedTransaction[], size: number): PreparedTransaction[][] {
    if (items.length === 0) {
        return [];
    }
    const ordered: PreparedTransaction[] = [...items].sort(compareByAmountAndDate);
    const multiDay: Set<number> = multiDayAmounts(ordered);
    const chunks: PreparedTransaction[][] = [];
    let current: PreparedTransaction[] = [];
    for (const item of ordered) {
        const prev: PreparedTransaction | undefined = current.at(-1);
        if (current.length >= size && prev !== undefined && canSplit(prev, item, multiDay)) {
            chunks.push([...current].sort(compareByDateAndExternalId));
            current = [];
        }
        current.push(item);
    }
    chunks.push([...current].sort(compareByDateAndExternalId));
    return chunks;
}
