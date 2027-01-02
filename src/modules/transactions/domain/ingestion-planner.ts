import { CandidatePool, MatchCandidate, MatchCriteria } from './cross-source-matcher';
import { CONFIDENT_AFFINITY } from './description-affinity';
import { toDateString } from './transaction.mapper';
import { BANK_CONNECTION_SOURCES, FILE_SOURCES, PreparedTransaction, Transaction, TransactionSource } from './transactions.types';

const FILE_SOURCE_SET: ReadonlySet<string> = new Set<string>(FILE_SOURCES);
const BANK_SOURCE_SET: ReadonlySet<string> = new Set<string>(BANK_CONNECTION_SOURCES);

export interface RowCandidate extends MatchCandidate {
    readonly row: Transaction;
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
}

export interface PlanContext {
    readonly source: TransactionSource;
    readonly existing: ReadonlyMap<string, Transaction>;
    readonly absorbedByExternalId: ReadonlyMap<string, Transaction>;
    readonly pool: CandidatePool<RowCandidate>;
    readonly newId: () => string;
}

export function toCandidate(row: Transaction): RowCandidate {
    return {
        id: row.id,
        amountMinor: Number(row.amountMinor),
        date: toDateString(row.date),
        createdAt: row.createdAt,
        normalizedDescription: row.normalizedDescription,
        row
    };
}

export function isFileSource(source: TransactionSource): boolean {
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

export function needsRecategorization(row: Transaction, item: PreparedTransaction): boolean {
    return row.categorySource !== 'user' && (row.description !== item.description || row.providerCategoryId !== item.providerCategoryId);
}

function decideExisting(row: Transaction, item: PreparedTransaction): Decision {
    return hasChanged(row, item) ? { kind: 'update', row, recategorize: needsRecategorization(row, item) } : { kind: 'unchanged' };
}

function isUnabsorbedBankRow(candidate: RowCandidate): boolean {
    return BANK_SOURCE_SET.has(candidate.row.source) && candidate.row.absorbedExternalId === null;
}

function bankPriority(candidate: RowCandidate): number {
    return isUnabsorbedBankRow(candidate) ? 1 : 0;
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

function decideExact(item: PreparedTransaction, context: PlanContext): Decision | null {
    const row: Transaction | undefined = context.existing.get(item.externalId);
    if (row !== undefined) {
        context.pool.markUsed(row.id);
        return decideExisting(row, item);
    }
    const absorbing: Transaction | undefined = isFileSource(context.source)
        ? context.absorbedByExternalId.get(item.externalId)
        : undefined;
    if (absorbing !== undefined) {
        context.pool.markUsed(absorbing.id);
        return { kind: 'duplicate' };
    }
    return null;
}

function matchPass(
    items: readonly PreparedTransaction[],
    decisions: (Decision | null)[],
    context: PlanContext,
    criteria: MatchCriteria<RowCandidate>
): void {
    for (let index: number = 0; index < items.length; index += 1) {
        const item: PreparedTransaction | undefined = items[index];
        if (item === undefined || decisions[index] !== null) {
            continue;
        }
        const match: RowCandidate | null = context.pool.take(item, criteria);
        if (match !== null) {
            decisions[index] = decisionForMatch(match, context);
        }
    }
}

function fallbackCriteria(source: TransactionSource, maxDays: number): MatchCriteria<RowCandidate> | null {
    if (isBankConnectionSource(source)) {
        return { maxDays };
    }
    return isFileSource(source) ? { maxDays, accept: isUnabsorbedBankRow } : null;
}

function runMatchPasses(items: readonly PreparedTransaction[], decisions: (Decision | null)[], context: PlanContext): void {
    const priority: ((candidate: RowCandidate) => number) | undefined = isFileSource(context.source) ? bankPriority : undefined;
    matchPass(items, decisions, context, { maxDays: 0, minAffinity: CONFIDENT_AFFINITY, priority });
    matchPass(items, decisions, context, { maxDays: 1, minAffinity: CONFIDENT_AFFINITY, priority });
    const sameDayFallback: MatchCriteria<RowCandidate> | null = fallbackCriteria(context.source, 0);
    if (sameDayFallback !== null) {
        matchPass(items, decisions, context, sameDayFallback);
    }
    const nextDayFallback: MatchCriteria<RowCandidate> | null = fallbackCriteria(context.source, 1);
    if (nextDayFallback !== null) {
        matchPass(items, decisions, context, nextDayFallback);
    }
}

function finalizeDecision(item: PreparedTransaction, context: PlanContext): Decision {
    const similar: RowCandidate | null = isFileSource(context.source) ? context.pool.peek(item) : null;
    return { kind: 'insert', id: context.newId(), similarTo: similar?.row ?? null };
}

export function plan(items: readonly PreparedTransaction[], context: PlanContext): PlannedItem[] {
    const decisions: (Decision | null)[] = items.map((item: PreparedTransaction): Decision | null => decideExact(item, context));
    if (isFileSource(context.source) || isBankConnectionSource(context.source)) {
        runMatchPasses(items, decisions, context);
    }
    return items.map((item: PreparedTransaction, index: number): PlannedItem => ({
        item,
        decision: decisions[index] ?? finalizeDecision(item, context)
    }));
}

export function decide(item: PreparedTransaction, context: PlanContext): Decision {
    const planned: PlannedItem | undefined = plan([item], context)[0];
    return planned === undefined ? { kind: 'insert', id: context.newId(), similarTo: null } : planned.decision;
}
