import { CardIssue } from './monthly-surplus.types';

export interface CardPayment {
    readonly countedMinor: number;
    readonly reason: CardIssue | null;
}

export interface PaymentClaim {
    readonly id: string;
    readonly amount: number;
    readonly ambiguous: boolean;
    limits: Map<string, number>;
}

interface Balance {
    used: number;
    latest?: Snapshot;
    readonly shares: Map<Reservation, Snapshot>;
}

interface Snapshot {
    readonly balance: Balance;
    share: number;
    remaining: number;
    next?: Snapshot;
}

type Reservation = ReadonlyMap<string, Snapshot>;

function snapshot(claim: PaymentClaim, balances: Map<string, Balance>): Reservation {
    const reservation: Map<string, Snapshot> = new Map();
    for (const [id, limit] of claim.limits) {
        const balance: Balance = balances.get(id) ?? { used: 0, shares: new Map() };
        const current: Snapshot = { balance, share: 0, remaining: limit - balance.used };
        if (balance.latest !== undefined) {
            balance.latest.next = current;
        }
        balance.latest = current;
        balances.set(id, balance);
        reservation.set(id, current);
    }
    return reservation;
}

function availableAt(start: Snapshot): number {
    let available: number = start.remaining;
    for (let step: Snapshot | undefined = start.next; step !== undefined; step = step.next) {
        available = Math.min(available, step.remaining);
    }
    return available;
}

function book(reservation: Reservation, start: Snapshot, amount: number): void {
    start.balance.used += amount;
    start.share += amount;
    for (let step: Snapshot | undefined = start; step !== undefined; step = step.next) {
        step.remaining -= amount;
    }
    if (start.share === 0) {
        start.balance.shares.delete(reservation);
        return;
    }
    if (reservation.size > 1) {
        start.balance.shares.set(reservation, start);
    }
}

function release(start: Snapshot, amount: number, path: Set<string>): void {
    for (const [prior, original] of start.balance.shares) {
        const shortage: number = amount - availableAt(start);
        if (shortage <= 0) {
            return;
        }
        const moved: number = allocate(prior, Math.min(original.share, shortage), path);
        if (moved > 0) {
            book(prior, original, -moved);
        }
    }
}

function take(reservation: Reservation, id: string, start: Snapshot, amount: number, path: Set<string>): number {
    if (path.has(id)) {
        return 0;
    }
    path.add(id);
    if (availableAt(start) < amount) {
        release(start, amount, path);
    }
    path.delete(id);
    const covered: number = Math.min(amount, Math.max(0, availableAt(start)));
    if (covered > 0) {
        book(reservation, start, covered);
    }
    return covered;
}

function allocate(reservation: Reservation, amount: number, path: Set<string>): number {
    let remaining: number = amount;
    for (const [id, start] of reservation) {
        if (remaining === 0) {
            break;
        }
        remaining -= take(reservation, id, start, remaining, path);
    }
    return amount - remaining;
}

function issueOf(claim: PaymentClaim, covered: number): CardIssue | null {
    if (claim.ambiguous) {
        return 'ambiguous_card_payment';
    }
    if (covered === claim.amount) {
        return null;
    }
    return covered > 0 ? 'card_total_mismatch' : 'missing_card_statement';
}

export function allocatePayments(claims: readonly PaymentClaim[]): ReadonlyMap<string, CardPayment> {
    const balances: Map<string, Balance> = new Map();
    const results: Map<string, CardPayment> = new Map();
    for (const claim of claims) {
        const covered: number = allocate(snapshot(claim, balances), claim.amount, new Set());
        results.set(claim.id, { countedMinor: covered - claim.amount, reason: issueOf(claim, covered) });
    }
    return results;
}
