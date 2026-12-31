import { dayNumber } from './calendar';
import { chunkOf } from './collections';
import { compareByDateAndExternalId } from './transaction-preparer';
import { MAX_CROSS_SOURCE_DAYS, PreparedTransaction } from './transactions.types';

const INTERACTION_SPAN_DAYS: number = MAX_CROSS_SOURCE_DAYS * 2;

function groupByAmount(items: readonly PreparedTransaction[]): Map<number, PreparedTransaction[]> {
    const byAmount: Map<number, PreparedTransaction[]> = new Map<number, PreparedTransaction[]>();
    for (const item of items) {
        const list: PreparedTransaction[] = byAmount.get(item.amountMinor) ?? [];
        list.push(item);
        byAmount.set(item.amountMinor, list);
    }
    return byAmount;
}

function splitAmountClusters(items: readonly PreparedTransaction[]): PreparedTransaction[][] {
    const clusters: PreparedTransaction[][] = [];
    let lastDay: number = Number.NEGATIVE_INFINITY;
    for (const item of items) {
        const day: number = dayNumber(item.date);
        const current: PreparedTransaction[] | undefined = clusters.at(-1);
        if (current !== undefined && day - lastDay <= INTERACTION_SPAN_DAYS) {
            current.push(item);
            lastDay = day;
            continue;
        }
        clusters.push([item]);
        lastDay = day;
    }
    return clusters;
}

function expandOversizedSingleDay(cluster: PreparedTransaction[], size: number): PreparedTransaction[][] {
    const first: PreparedTransaction | undefined = cluster[0];
    const last: PreparedTransaction | undefined = cluster.at(-1);
    if (cluster.length <= size || first === undefined || last === undefined || first.date !== last.date) {
        return [cluster];
    }
    return chunkOf(cluster, size);
}

function appendAmountClusters(sameAmount: readonly PreparedTransaction[], size: number, target: PreparedTransaction[][]): void {
    for (const cluster of splitAmountClusters(sameAmount)) {
        target.push(...expandOversizedSingleDay(cluster, size));
    }
}

function compareClusterStart(left: readonly PreparedTransaction[], right: readonly PreparedTransaction[]): number {
    const firstLeft: PreparedTransaction | undefined = left[0];
    const firstRight: PreparedTransaction | undefined = right[0];
    if (firstLeft === undefined || firstRight === undefined) {
        return 0;
    }
    return compareByDateAndExternalId(firstLeft, firstRight);
}

function buildAtomicClusters(items: readonly PreparedTransaction[], size: number): PreparedTransaction[][] {
    const clusters: PreparedTransaction[][] = [];
    for (const sameAmount of groupByAmount(items).values()) {
        appendAmountClusters(sameAmount, size, clusters);
    }
    clusters.sort(compareClusterStart);
    return clusters;
}

function packClusters(clusters: readonly PreparedTransaction[][], size: number): PreparedTransaction[][] {
    const chunks: PreparedTransaction[][] = [];
    let current: PreparedTransaction[] = [];
    for (const cluster of clusters) {
        if (current.length > 0 && current.length + cluster.length > size) {
            chunks.push([...current].sort(compareByDateAndExternalId));
            current = [];
        }
        current = current.length === 0 ? [...cluster] : current.concat(cluster);
    }
    if (current.length > 0) {
        chunks.push([...current].sort(compareByDateAndExternalId));
    }
    return chunks;
}

export function chunkForIngestion(items: readonly PreparedTransaction[], size: number): PreparedTransaction[][] {
    if (items.length === 0) {
        return [];
    }
    const ordered: PreparedTransaction[] = [...items].sort(compareByDateAndExternalId);
    if (ordered.length <= size) {
        return [ordered];
    }
    return packClusters(buildAtomicClusters(ordered, size), size);
}
