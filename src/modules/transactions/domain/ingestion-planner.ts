import { CandidatePool, MatchCandidate, MatchCriteria, MatchSubject } from './cross-source-matcher';
import { CONFIDENT_AFFINITY, EXACT_AFFINITY } from './description-affinity';
import { toDateString } from './transaction.mapper';
import {
    BANK_CONNECTION_SOURCES,
    DateRange,
    FILE_SOURCES,
    PreparedTransaction,
    Transaction,
    TransactionSnapshot,
    TransactionSource
} from './transactions.types';

const FILE_SOURCE_SET: ReadonlySet<string> = new Set<string>(FILE_SOURCES);
const BANK_SOURCE_SET: ReadonlySet<string> = new Set<string>(BANK_CONNECTION_SOURCES);

export interface RowCandidate extends MatchCandidate {
    readonly row: Transaction;
    readonly importPeriod: DateRange | null;
}

export interface LinkedRow {
    readonly row: Transaction;
    readonly snapshot: TransactionSnapshot;
}

export type Decision =
    | { readonly kind: 'unchanged' }
    | { readonly kind: 'duplicate' }
    | { readonly kind: 'absorb'; readonly target: Transaction }
    | { readonly kind: 'update'; readonly row: Transaction; readonly recategorize: boolean }
    | { readonly kind: 'insert'; readonly id: string; readonly similarTo: Transaction | null }
    | { readonly kind: 'supersede'; readonly id: string; readonly file: Transaction };

export interface PlannedItem {
    readonly item: PreparedTransaction;
    readonly decision: Decision;
    readonly matched: Transaction | null;
}

interface DecisionStep {
    readonly decision: Decision;
    readonly matched: Transaction | null;
}

export interface PlanContext {
    readonly source: TransactionSource;
    readonly existing: ReadonlyMap<string, Transaction>;
    readonly absorbedByExternalId: ReadonlyMap<string, Transaction>;
    readonly linkedByExternalId: ReadonlyMap<string, readonly LinkedRow[]>;
    readonly pool: CandidatePool<RowCandidate>;
    readonly batchRange: DateRange | null;
    readonly newId: () => string;
}

export function rangeOf(items: readonly Pick<PreparedTransaction, 'date'>[]): DateRange | null {
    const first: Pick<PreparedTransaction, 'date'> | undefined = items[0];
    if (first === undefined) {
        return null;
    }
    let fromDate: string = first.date;
    let toDate: string = first.date;
    for (const item of items) {
        if (item.date < fromDate) {
            fromDate = item.date;
        }
        if (item.date > toDate) {
            toDate = item.date;
        }
    }
    return { fromDate, toDate };
}

export function toCandidate(row: Transaction, importPeriod: DateRange | null): RowCandidate {
    return {
        id: row.id,
        amountMinor: Number(row.amountMinor),
        date: toDateString(row.date),
        createdAt: row.createdAt,
        normalizedDescription: row.normalizedDescription,
        row,
        importPeriod
    };
}

export function isFileSource(source: string): boolean {
    return FILE_SOURCE_SET.has(source);
}

export function isBankConnectionSource(source: TransactionSource): boolean {
    return BANK_SOURCE_SET.has(source);
}

export function hasChanged(row: Transaction, item: PreparedTransaction): boolean {
    return (
        toDateString(row.date) !== item.date ||
        Number(row.amountMinor) !== item.amountMinor ||
        row.description !== item.description ||
        row.providerCategoryId !== item.providerCategoryId ||
        row.counterpartyName !== item.counterpartyName ||
        row.counterpartyKey !== item.counterpartyKey
    );
}

function hasChangedFromSnapshot(snapshot: TransactionSnapshot, item: PreparedTransaction): boolean {
    return (
        snapshot.date !== item.date ||
        snapshot.amountMinor !== item.amountMinor ||
        snapshot.description !== item.description ||
        snapshot.providerCategoryId !== item.providerCategoryId ||
        snapshot.counterpartyName !== item.counterpartyName ||
        snapshot.counterpartyKey !== item.counterpartyKey
    );
}

export function needsRecategorization(row: Transaction, item: PreparedTransaction): boolean {
    return row.categorySource !== 'user' && (row.description !== item.description || row.providerCategoryId !== item.providerCategoryId);
}

function decideExisting(row: Transaction, item: PreparedTransaction): Decision {
    return hasChanged(row, item) ? { kind: 'update', row, recategorize: needsRecategorization(row, item) } : { kind: 'unchanged' };
}

function linkChanged(link: LinkedRow, item: PreparedTransaction): boolean {
    return hasChanged(link.row, item) && (hasChangedFromSnapshot(link.snapshot, item) || Number(link.row.amountMinor) !== item.amountMinor);
}

function decideLink(link: LinkedRow, item: PreparedTransaction): Decision {
    if (!linkChanged(link, item)) {
        return { kind: 'duplicate' };
    }
    return { kind: 'update', row: link.row, recategorize: needsRecategorization(link.row, item) };
}

function isUnabsorbedBankRow(candidate: RowCandidate): boolean {
    return BANK_SOURCE_SET.has(candidate.row.source) && candidate.row.absorbedExternalId === null;
}

function isFileOrAbsorbed(candidate: RowCandidate): boolean {
    return !isUnabsorbedBankRow(candidate);
}

function isInRange(date: string, range: DateRange | null): boolean {
    return range !== null && date >= range.fromDate && date <= range.toDate;
}

function isMutualPeriodMatch(candidate: RowCandidate, subject: MatchSubject, batchRange: DateRange | null): boolean {
    return isInRange(candidate.date, batchRange) && isInRange(subject.date, candidate.importPeriod);
}

function decisionForMatch(match: RowCandidate, context: PlanContext): Decision {
    if (isBankConnectionSource(context.source)) {
        return { kind: 'supersede', id: context.newId(), file: match.row };
    }
    if (isUnabsorbedBankRow(match)) {
        return { kind: 'absorb', target: match.row };
    }
    return { kind: 'duplicate' };
}

function decideExact(item: PreparedTransaction, context: PlanContext): DecisionStep | null {
    const row: Transaction | undefined = context.existing.get(item.externalId);
    if (row !== undefined && !context.pool.isUsed(row.id)) {
        context.pool.markUsed(row.id);
        return { decision: decideExisting(row, item), matched: row };
    }
    const absorbing: Transaction | undefined = isFileSource(context.source) ? context.absorbedByExternalId.get(item.externalId) : undefined;
    if (absorbing !== undefined && !context.pool.isUsed(absorbing.id)) {
        context.pool.markUsed(absorbing.id);
        return { decision: { kind: 'duplicate' }, matched: absorbing };
    }
    return null;
}

function takeUnusedLink(links: readonly LinkedRow[] | undefined, pool: CandidatePool<RowCandidate>): LinkedRow | null {
    if (links === undefined) {
        return null;
    }
    for (const candidate of links) {
        if (!pool.isUsed(candidate.row.id)) {
            pool.markUsed(candidate.row.id);
            return candidate;
        }
    }
    return null;
}

function linkPass(items: readonly PreparedTransaction[], steps: (DecisionStep | null)[], context: PlanContext): void {
    for (const [index, item] of items.entries()) {
        if (steps[index] !== null) {
            continue;
        }
        const link: LinkedRow | null = takeUnusedLink(context.linkedByExternalId.get(item.externalId), context.pool);
        if (link !== null) {
            steps[index] = { decision: decideLink(link, item), matched: link.row };
        }
    }
}

function matchPass(
    items: readonly PreparedTransaction[],
    steps: (DecisionStep | null)[],
    context: PlanContext,
    criteria: MatchCriteria<RowCandidate>
): void {
    for (const [index, item] of items.entries()) {
        if (steps[index] !== null) {
            continue;
        }
        const match: RowCandidate | null = context.pool.take(item, criteria);
        if (match !== null) {
            steps[index] = { decision: decisionForMatch(match, context), matched: match.row };
        }
    }
}

function runFilePasses(items: readonly PreparedTransaction[], steps: (DecisionStep | null)[], context: PlanContext): void {
    const range: DateRange | null = context.batchRange;
    const nextDayFile = (candidate: RowCandidate, subject: MatchSubject): boolean =>
        isFileOrAbsorbed(candidate) && isMutualPeriodMatch(candidate, subject, range);
    matchPass(items, steps, context, { maxDays: 0, minAffinity: EXACT_AFFINITY, accept: isFileOrAbsorbed, rankByAffinity: true });
    matchPass(items, steps, context, { maxDays: 0, minAffinity: CONFIDENT_AFFINITY, accept: isFileOrAbsorbed, rankByAffinity: true });
    matchPass(items, steps, context, { maxDays: 0, accept: isUnabsorbedBankRow, rankByAffinity: false });
    matchPass(items, steps, context, { maxDays: 1, minAffinity: EXACT_AFFINITY, accept: nextDayFile, rankByAffinity: true });
    matchPass(items, steps, context, { maxDays: 1, minAffinity: CONFIDENT_AFFINITY, accept: nextDayFile, rankByAffinity: true });
    matchPass(items, steps, context, { maxDays: 1, accept: isUnabsorbedBankRow, rankByAffinity: false });
}

function runMatchPasses(items: readonly PreparedTransaction[], steps: (DecisionStep | null)[], context: PlanContext): void {
    if (isBankConnectionSource(context.source)) {
        matchPass(items, steps, context, { maxDays: 0, rankByAffinity: false });
        matchPass(items, steps, context, { maxDays: 1, rankByAffinity: false });
        return;
    }
    runFilePasses(items, steps, context);
}

function finalizeDecision(item: PreparedTransaction, context: PlanContext): Decision {
    const similar: RowCandidate | null = isFileSource(context.source) ? context.pool.peek(item, { rankByAffinity: true }) : null;
    return { kind: 'insert', id: context.newId(), similarTo: similar?.row ?? null };
}

export function plan(items: readonly PreparedTransaction[], context: PlanContext): PlannedItem[] {
    const steps: (DecisionStep | null)[] = items.map((item: PreparedTransaction): DecisionStep | null => decideExact(item, context));
    if (isFileSource(context.source)) {
        linkPass(items, steps, context);
    }
    if (isFileSource(context.source) || isBankConnectionSource(context.source)) {
        runMatchPasses(items, steps, context);
    }
    return items.map((item: PreparedTransaction, index: number): PlannedItem => {
        const step: DecisionStep | null = steps[index] ?? null;
        return step === null
            ? { item, decision: finalizeDecision(item, context), matched: null }
            : { item, decision: step.decision, matched: step.matched };
    });
}

export function decide(item: PreparedTransaction, context: PlanContext): Decision {
    const planned: PlannedItem | undefined = plan([item], context)[0];
    return planned === undefined ? { kind: 'insert', id: context.newId(), similarTo: null } : planned.decision;
}
