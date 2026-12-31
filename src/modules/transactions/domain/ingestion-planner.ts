import { CandidatePool, MatchCandidate } from './cross-source-matcher';
import { toDateString } from './transaction.mapper';
import { BANK_CONNECTION_SOURCES, FILE_SOURCES, PreparedTransaction, Transaction, TransactionSource } from './transactions.types';

export interface RowCandidate extends MatchCandidate {
    readonly row: Transaction;
}

export type Decision =
    | { readonly kind: 'unchanged' }
    | { readonly kind: 'duplicate' }
    | { readonly kind: 'absorb'; readonly target: Transaction }
    | { readonly kind: 'update'; readonly row: Transaction; readonly recategorize: boolean }
    | { readonly kind: 'insert'; readonly id: string }
    | { readonly kind: 'supersede'; readonly id: string; readonly file: Transaction };

export interface PlannedItem {
    readonly item: PreparedTransaction;
    readonly decision: Decision;
}

export interface PlanContext {
    readonly source: TransactionSource;
    readonly existing: ReadonlyMap<string, Transaction>;
    readonly absorbedIds: ReadonlySet<string>;
    readonly pool: CandidatePool<RowCandidate>;
    readonly newId: () => string;
}

export function toCandidate(row: Transaction): RowCandidate {
    return { id: row.id, amountMinor: Number(row.amountMinor), date: toDateString(row.date), createdAt: row.createdAt, row };
}

export function isFileSource(source: TransactionSource): boolean {
    return FILE_SOURCES.includes(source);
}

export function isBankConnectionSource(source: TransactionSource): boolean {
    return BANK_CONNECTION_SOURCES.includes(source);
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

interface PendingSlot {
    readonly index: number;
    readonly item: PreparedTransaction;
}

function resolveWithoutPool(item: PreparedTransaction, context: PlanContext): Decision | null {
    const row: Transaction | undefined = context.existing.get(item.externalId);
    if (row !== undefined) {
        return decideExisting(row, item);
    }
    if (isFileSource(context.source) && context.absorbedIds.has(item.externalId)) {
        return { kind: 'duplicate' };
    }
    return null;
}

function crossSourceDecision(match: RowCandidate | null, context: PlanContext): Decision {
    if (match === null) {
        return { kind: 'insert', id: context.newId() };
    }
    return isBankConnectionSource(context.source)
        ? { kind: 'supersede', id: context.newId(), file: match.row }
        : { kind: 'absorb', target: match.row };
}

function collectPending(items: readonly PreparedTransaction[], decisions: readonly (Decision | null)[]): PendingSlot[] {
    const pending: PendingSlot[] = [];
    for (let index: number = 0; index < items.length; index += 1) {
        const item: PreparedTransaction | undefined = items[index];
        if (decisions[index] === null && item !== undefined) {
            pending.push({ index, item });
        }
    }
    return pending;
}

export function decide(item: PreparedTransaction, context: PlanContext): Decision {
    return resolveWithoutPool(item, context) ?? crossSourceDecision(context.pool.take(item), context);
}

export function plan(items: readonly PreparedTransaction[], context: PlanContext): PlannedItem[] {
    const decisions: (Decision | null)[] = items.map((item: PreparedTransaction): Decision | null => resolveWithoutPool(item, context));
    const pending: PendingSlot[] = collectPending(items, decisions);
    const matches: (RowCandidate | null)[] = context.pool.matchAll(pending.map((slot: PendingSlot): PreparedTransaction => slot.item));
    for (let index: number = 0; index < pending.length; index += 1) {
        const slot: PendingSlot | undefined = pending[index];
        if (slot !== undefined) {
            decisions[slot.index] = crossSourceDecision(matches[index] ?? null, context);
        }
    }
    return items.map((item: PreparedTransaction, index: number): PlannedItem => ({
        item,
        decision: decisions[index] ?? { kind: 'insert', id: context.newId() }
    }));
}
