import { daysBetween, signedDaysBetween } from './recurring-dates';
import { merchantKeyOf } from './merchant-key';
import { DetectorTransaction, MERCHANT_KEY_MIN_LENGTH, MIRROR_MAX_DAYS, REFUND_MAX_DAYS, REFUND_VALUE_TOLERANCE } from './recurring.types';

export type PairCandidate = Pick<
    DetectorTransaction,
    'id' | 'date' | 'amountMinor' | 'accountId' | 'dictionaryPattern' | 'normalizedDescription' | 'counterpartyKey'
> & { readonly explicitRefund?: boolean };

type Candidates = readonly PairCandidate[];

function byDateThenId(left: PairCandidate, right: PairCandidate): number {
    return left.date.localeCompare(right.date) || left.id.localeCompare(right.id);
}

function pushTo(index: Map<string, PairCandidate[]>, key: string, transaction: PairCandidate): void {
    const bucket: PairCandidate[] = index.get(key) ?? [];
    bucket.push(transaction);
    index.set(key, bucket);
}

function closestMirror(rows: Candidates, outflow: PairCandidate, used: ReadonlySet<string>, maxDays: number): PairCandidate | null {
    let best: PairCandidate | null = null;
    let distance: number = maxDays + 1;
    for (const candidate of rows) {
        const days: number = daysBetween(candidate.date, outflow.date);
        if (days < distance && !used.has(candidate.id) && candidate.accountId !== outflow.accountId) {
            best = candidate;
            distance = days;
        }
    }
    return best;
}

function inflowsByAmountOf(transactions: Candidates): ReadonlyMap<string, Candidates> {
    const inflowsByAmount: Map<string, PairCandidate[]> = new Map<string, PairCandidate[]>();
    for (const transaction of transactions) {
        if (transaction.amountMinor > 0) {
            pushTo(inflowsByAmount, String(transaction.amountMinor), transaction);
        }
    }
    return inflowsByAmount;
}

export function findMirrorPairs(transactions: Candidates, maxDays: number = MIRROR_MAX_DAYS): ReadonlyMap<string, PairCandidate> {
    const pairs: Map<string, PairCandidate> = new Map();
    const inflowsByAmount: ReadonlyMap<string, Candidates> = inflowsByAmountOf(transactions);
    const mirrored: Set<string> = new Set<string>();
    const outflows: PairCandidate[] = transactions.filter((item: PairCandidate): boolean => item.amountMinor < 0).toSorted(byDateThenId);
    for (const outflow of outflows) {
        const candidates: Candidates = inflowsByAmount.get(String(-outflow.amountMinor)) ?? [];
        const mirror: PairCandidate | null = closestMirror(candidates, outflow, mirrored, maxDays);
        if (mirror !== null) {
            mirrored.add(mirror.id);
            pairs.set(outflow.id, mirror);
        }
    }
    return pairs;
}

export function findMirrorIds(transactions: Candidates): ReadonlySet<string> {
    const pairs: ReadonlyMap<string, PairCandidate> = findMirrorPairs(transactions);
    return new Set([...pairs.keys(), ...Array.from(pairs.values(), (row: PairCandidate): string => row.id)]);
}

const REFUND_PREFIX: RegExp = /^(?:(?:ESTORNO|CRED|CREDITO|DEVOLUCAO|REEMBOLSO)\s+)(?:(?:DE|DA|DO)\s+)?/;

function withoutRefundPrefix(key: string): string {
    let current: string = key;
    let previous: string = '';
    while (previous !== current) {
        previous = current;
        current = current.replace(REFUND_PREFIX, '').trim();
    }
    return current;
}

function refundKeys(transaction: PairCandidate): readonly string[] {
    const keys: string[] = [];
    const merchant: string | null = merchantKeyOf(transaction);
    if (merchant !== null) {
        keys.push(`m:${merchant}`);
        const stripped: string = transaction.amountMinor > 0 ? withoutRefundPrefix(merchant) : merchant;
        if (stripped !== merchant && stripped.length >= MERCHANT_KEY_MIN_LENGTH) {
            keys.push(`m:${stripped}`);
        }
    }
    if (transaction.counterpartyKey !== null) {
        keys.push(`c:${transaction.counterpartyKey}`);
    }
    return keys;
}

function fitsRefund(refund: PairCandidate, purchase: PairCandidate, returned: number): boolean {
    const elapsed: number = signedDaysBetween(purchase.date, refund.date);
    const cost: number = -purchase.amountMinor;
    if (elapsed < 0 || elapsed > REFUND_MAX_DAYS) {
        return false;
    }
    const near: boolean = Math.abs(cost - refund.amountMinor) <= REFUND_VALUE_TOLERANCE * cost;
    if (refund.explicitRefund === undefined) {
        return returned === 0 && near;
    }
    return refund.amountMinor + returned <= cost && (refund.explicitRefund || near);
}

function purchaseOf(
    refund: PairCandidate,
    purchases: ReadonlyMap<string, Candidates>,
    returned: ReadonlyMap<string, number>
): PairCandidate | undefined {
    const matches: PairCandidate[] = refundKeys(refund).flatMap((key: string): Candidates => purchases.get(key) ?? []);
    let latest: PairCandidate | undefined;
    for (const purchase of matches) {
        if (!fitsRefund(refund, purchase, returned.get(purchase.id) ?? 0)) {
            continue;
        }
        if (-purchase.amountMinor === refund.amountMinor) {
            return purchase;
        }
        if (latest === undefined || byDateThenId(latest, purchase) < 0) {
            latest = purchase;
        }
    }
    return latest;
}

function purchasesByKey(ordered: readonly PairCandidate[]): Map<string, PairCandidate[]> {
    const purchases: Map<string, PairCandidate[]> = new Map();
    const entries: [string, PairCandidate][] = ordered
        .filter((row: PairCandidate): boolean => row.amountMinor < 0)
        .toReversed()
        .flatMap((row: PairCandidate): [string, PairCandidate][] =>
            refundKeys(row).map((key: string): [string, PairCandidate] => [key, row])
        );
    for (const [key, row] of entries) {
        pushTo(purchases, key, row);
    }
    return purchases;
}

export function findRefundPairs(transactions: Candidates): ReadonlyMap<string, string> {
    const ordered: PairCandidate[] = transactions.toSorted(byDateThenId);
    const purchases: ReadonlyMap<string, PairCandidate[]> = purchasesByKey(ordered);
    const returned: Map<string, number> = new Map();
    const refundOf: Map<string, string> = new Map();
    for (const refund of ordered) {
        if (refund.amountMinor <= 0) {
            continue;
        }
        const purchase: PairCandidate | undefined = purchaseOf(refund, purchases, returned);
        if (purchase !== undefined) {
            refundOf.set(refund.id, purchase.id);
            returned.set(purchase.id, (returned.get(purchase.id) ?? 0) + refund.amountMinor);
        }
    }
    return refundOf;
}

export function findRefundedIds(transactions: Candidates): ReadonlySet<string> {
    return new Set(findRefundPairs(transactions).values());
}

function dropSamples(transactions: readonly DetectorTransaction[]): readonly DetectorTransaction[] {
    const hasReal: boolean = transactions.some((transaction: DetectorTransaction): boolean => !transaction.isSample);
    return hasReal ? transactions.filter((transaction: DetectorTransaction): boolean => !transaction.isSample) : transactions;
}

export function selectEligible(transactions: readonly DetectorTransaction[]): readonly DetectorTransaction[] {
    const pool: readonly DetectorTransaction[] = dropSamples(transactions);
    const mirrored: ReadonlySet<string> = findMirrorIds(pool);
    const remaining: readonly DetectorTransaction[] = pool.filter(
        (transaction: DetectorTransaction): boolean => !mirrored.has(transaction.id)
    );
    const refunded: ReadonlySet<string> = findRefundedIds(remaining);
    return remaining.filter(
        (transaction: DetectorTransaction): boolean =>
            transaction.amountMinor < 0 &&
            transaction.categoryKind !== 'transfer' &&
            transaction.installmentTotal === null &&
            !refunded.has(transaction.id)
    );
}
