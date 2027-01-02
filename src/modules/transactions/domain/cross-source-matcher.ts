import { daysBetween } from './calendar';
import { descriptionAffinity } from './description-affinity';
import { MAX_CROSS_SOURCE_DAYS } from './transactions.types';

export interface MatchCandidate {
    readonly id: string;
    readonly amountMinor: number;
    readonly date: string;
    readonly createdAt: Date;
    readonly normalizedDescription: string;
}

export interface MatchSubject {
    readonly amountMinor: number;
    readonly date: string;
    readonly normalizedDescription: string;
}

export interface MatchCriteria<T extends MatchCandidate = MatchCandidate> {
    readonly maxDays?: number;
    readonly minAffinity?: number;
    readonly accept?: (candidate: T, subject: MatchSubject) => boolean;
    readonly rankByAffinity?: boolean;
}

interface ScoredCandidate<T extends MatchCandidate> {
    readonly candidate: T;
    readonly affinity: number;
    readonly distance: number;
}

function isBetter<T extends MatchCandidate>(
    challenger: ScoredCandidate<T>,
    incumbent: ScoredCandidate<T>,
    rankByAffinity: boolean
): boolean {
    if (rankByAffinity && challenger.affinity !== incumbent.affinity) {
        return challenger.affinity > incumbent.affinity;
    }
    if (challenger.distance !== incumbent.distance) {
        return challenger.distance < incumbent.distance;
    }
    const byAge: number = challenger.candidate.createdAt.getTime() - incumbent.candidate.createdAt.getTime();
    return byAge !== 0 ? byAge < 0 : challenger.candidate.id < incumbent.candidate.id;
}

function scoreOf<T extends MatchCandidate>(candidate: T, subject: MatchSubject, criteria?: MatchCriteria<T>): ScoredCandidate<T> | null {
    if (criteria?.accept !== undefined && !criteria.accept(candidate, subject)) {
        return null;
    }
    const distance: number = daysBetween(candidate.date, subject.date);
    if (distance > (criteria?.maxDays ?? MAX_CROSS_SOURCE_DAYS)) {
        return null;
    }
    const affinity: number = descriptionAffinity(candidate.normalizedDescription, subject.normalizedDescription);
    if (affinity < (criteria?.minAffinity ?? 0)) {
        return null;
    }
    return { candidate, affinity, distance };
}

function bestOf<T extends MatchCandidate>(
    candidates: readonly T[],
    used: ReadonlySet<string>,
    subject: MatchSubject,
    criteria?: MatchCriteria<T>
): T | null {
    const rankByAffinity: boolean = criteria?.rankByAffinity ?? true;
    let best: ScoredCandidate<T> | null = null;
    for (const candidate of candidates) {
        if (used.has(candidate.id)) {
            continue;
        }
        const scored: ScoredCandidate<T> | null = scoreOf(candidate, subject, criteria);
        if (scored !== null && (best === null || isBetter(scored, best, rankByAffinity))) {
            best = scored;
        }
    }
    return best?.candidate ?? null;
}

export class CandidatePool<T extends MatchCandidate = MatchCandidate> {
    private readonly byAmount: Map<number, T[]> = new Map<number, T[]>();
    private readonly taken: Set<string> = new Set<string>();

    public constructor(candidates: readonly T[]) {
        for (const candidate of candidates) {
            const sameAmount: T[] = this.byAmount.get(candidate.amountMinor) ?? [];
            sameAmount.push(candidate);
            this.byAmount.set(candidate.amountMinor, sameAmount);
        }
    }

    public markUsed(id: string): void {
        this.taken.add(id);
    }

    public isUsed(id: string): boolean {
        return this.taken.has(id);
    }

    public peek(subject: MatchSubject, criteria?: MatchCriteria<T>): T | null {
        const candidates: T[] = this.byAmount.get(subject.amountMinor) ?? [];
        return bestOf(candidates, this.taken, subject, criteria);
    }

    public take(subject: MatchSubject, criteria?: MatchCriteria<T>): T | null {
        const best: T | null = this.peek(subject, criteria);
        if (best === null) {
            return null;
        }
        this.taken.add(best.id);
        return best;
    }
}
