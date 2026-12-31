import { MatchCandidate, matchCrossSource } from './cross-source-matcher';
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
    readonly candidates: readonly RowCandidate[];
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

function resolveDirect(item: PreparedTransaction, context: PlanContext): Decision | null {
    const row: Transaction | undefined = context.existing.get(item.externalId);
    if (row !== undefined) {
        return decideExisting(row, item);
    }
    if (isFileSource(context.source) && context.absorbedIds.has(item.externalId)) {
        return { kind: 'duplicate' };
    }
    return null;
}

function crossSourceDecision(match: RowCandidate | undefined, context: PlanContext): Decision {
    if (match === undefined) {
        return { kind: 'insert', id: context.newId() };
    }
    return isBankConnectionSource(context.source)
        ? { kind: 'supersede', id: context.newId(), file: match.row }
        : { kind: 'absorb', target: match.row };
}

function matchPending(pending: readonly PreparedTransaction[], candidates: readonly RowCandidate[]): Map<string, RowCandidate> {
    const matches: (RowCandidate | null)[] = matchCrossSource(pending, candidates);
    const byExternalId: Map<string, RowCandidate> = new Map<string, RowCandidate>();
    for (let index: number = 0; index < pending.length; index += 1) {
        const item: PreparedTransaction | undefined = pending[index];
        const match: RowCandidate | null | undefined = matches[index];
        if (item !== undefined && match !== null && match !== undefined) {
            byExternalId.set(item.externalId, match);
        }
    }
    return byExternalId;
}

export function plan(items: readonly PreparedTransaction[], context: PlanContext): PlannedItem[] {
    const pending: PreparedTransaction[] = items.filter((item: PreparedTransaction): boolean => resolveDirect(item, context) === null);
    const matched: Map<string, RowCandidate> = matchPending(pending, context.candidates);
    return items.map((item: PreparedTransaction): PlannedItem => ({
        item,
        decision: resolveDirect(item, context) ?? crossSourceDecision(matched.get(item.externalId), context)
    }));
}
