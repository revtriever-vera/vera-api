import { toCategoryOrigin, toDateString } from './transaction.mapper';
import {
    CATEGORY_ORIGINS,
    CategorizationOutcome,
    IMPORT_CHANGE_KINDS,
    PreparedTransaction,
    TRANSACTION_SOURCES,
    Transaction,
    TransactionImportChange,
    TransactionPatch,
    TransactionSnapshot,
    TransactionSource
} from './transactions.types';

const ALL_SOURCES: readonly TransactionSource[] = Object.values(TRANSACTION_SOURCES);

export type RestorePlan =
    | { readonly kind: 'skip' }
    | { readonly kind: 'noop' }
    | { readonly kind: 'restore'; readonly patch: TransactionPatch };

export interface HandoverPlan {
    readonly patch: TransactionPatch;
    readonly changedContent: boolean;
    readonly skipped: boolean;
}

function toStoredSource(value: string): TransactionSource {
    return ALL_SOURCES.find((candidate: TransactionSource): boolean => candidate === value) ?? TRANSACTION_SOURCES.sample;
}

export function snapshotOfRow(row: Transaction): TransactionSnapshot {
    return {
        source: toStoredSource(row.source),
        externalId: row.externalId,
        date: toDateString(row.date),
        amountMinor: Number(row.amountMinor),
        description: row.description,
        normalizedDescription: row.normalizedDescription,
        counterpartyName: row.counterpartyName,
        counterpartyKey: row.counterpartyKey,
        providerCategoryId: row.providerCategoryId,
        installmentNumber: row.installmentNumber,
        installmentTotal: row.installmentTotal,
        categoryId: row.categoryId,
        categorySource: toCategoryOrigin(row.categorySource),
        ruleId: row.ruleId
    };
}

export function updatedSnapshotOf(
    row: Transaction,
    item: PreparedTransaction,
    outcome: CategorizationOutcome | undefined
): TransactionSnapshot {
    return {
        source: toStoredSource(row.source),
        externalId: row.externalId,
        date: item.date,
        amountMinor: item.amountMinor,
        description: item.description,
        normalizedDescription: item.normalizedDescription,
        counterpartyName: item.counterpartyName,
        counterpartyKey: item.counterpartyKey,
        providerCategoryId: item.providerCategoryId,
        installmentNumber: item.installmentNumber,
        installmentTotal: item.installmentTotal,
        categoryId: outcome === undefined ? row.categoryId : outcome.categoryId,
        categorySource: outcome === undefined ? toCategoryOrigin(row.categorySource) : outcome.source,
        ruleId: outcome === undefined ? row.ruleId : outcome.ruleId
    };
}

export function matchedSnapshotOf(source: TransactionSource, item: PreparedTransaction, matched: Transaction): TransactionSnapshot {
    return {
        source,
        externalId: item.externalId,
        date: item.date,
        amountMinor: item.amountMinor,
        description: item.description,
        normalizedDescription: item.normalizedDescription,
        counterpartyName: item.counterpartyName,
        counterpartyKey: item.counterpartyKey,
        providerCategoryId: item.providerCategoryId,
        installmentNumber: item.installmentNumber,
        installmentTotal: item.installmentTotal,
        categoryId: matched.categoryId,
        categorySource: toCategoryOrigin(matched.categorySource),
        ruleId: matched.ruleId
    };
}

function coreContentMatches(row: Transaction, snapshot: TransactionSnapshot): boolean {
    return (
        toDateString(row.date) === snapshot.date &&
        Number(row.amountMinor) === snapshot.amountMinor &&
        row.description === snapshot.description &&
        row.normalizedDescription === snapshot.normalizedDescription
    );
}

function extraContentMatches(row: Transaction, snapshot: TransactionSnapshot): boolean {
    return (
        row.counterpartyName === snapshot.counterpartyName &&
        row.counterpartyKey === snapshot.counterpartyKey &&
        row.providerCategoryId === snapshot.providerCategoryId &&
        row.installmentNumber === snapshot.installmentNumber &&
        row.installmentTotal === snapshot.installmentTotal
    );
}

export function contentMatches(row: Transaction, snapshot: TransactionSnapshot): boolean {
    return coreContentMatches(row, snapshot) && extraContentMatches(row, snapshot);
}

export function categoryMatches(row: Transaction, snapshot: TransactionSnapshot): boolean {
    return row.categoryId === snapshot.categoryId && row.categorySource === snapshot.categorySource && row.ruleId === snapshot.ruleId;
}

function coreSnapshotsEqual(left: TransactionSnapshot, right: TransactionSnapshot): boolean {
    return (
        left.source === right.source &&
        left.externalId === right.externalId &&
        left.date === right.date &&
        left.amountMinor === right.amountMinor &&
        left.description === right.description &&
        left.normalizedDescription === right.normalizedDescription
    );
}

function extraSnapshotsEqual(left: TransactionSnapshot, right: TransactionSnapshot): boolean {
    return (
        left.counterpartyName === right.counterpartyName &&
        left.counterpartyKey === right.counterpartyKey &&
        left.providerCategoryId === right.providerCategoryId &&
        left.installmentNumber === right.installmentNumber &&
        left.installmentTotal === right.installmentTotal
    );
}

export function snapshotsEqual(left: TransactionSnapshot, right: TransactionSnapshot): boolean {
    return coreSnapshotsEqual(left, right) && extraSnapshotsEqual(left, right);
}

function contentPatchOf(snapshot: TransactionSnapshot): TransactionPatch {
    return {
        date: snapshot.date,
        amountMinor: snapshot.amountMinor,
        description: snapshot.description,
        normalizedDescription: snapshot.normalizedDescription,
        counterpartyName: snapshot.counterpartyName,
        counterpartyKey: snapshot.counterpartyKey,
        providerCategoryId: snapshot.providerCategoryId,
        installmentNumber: snapshot.installmentNumber,
        installmentTotal: snapshot.installmentTotal
    };
}

function identityPatchOf(row: Transaction, target: TransactionSnapshot, externalIdTaken: boolean): TransactionPatch {
    const sourcePatch: TransactionPatch = target.source === row.source ? {} : { source: target.source };
    const canChangeId: boolean = target.externalId !== row.externalId && !externalIdTaken;
    return canChangeId ? { ...sourcePatch, externalId: target.externalId } : sourcePatch;
}

function categoryRestorePatch(
    row: Transaction,
    change: TransactionImportChange,
    activeCategories: ReadonlySet<string>
): TransactionPatch {
    if (!change.categoryUpdated || row.categorySource === CATEGORY_ORIGINS.user || !categoryMatches(row, change.afterState)) {
        return {};
    }
    const before: TransactionSnapshot = change.beforeState;
    if (before.categoryId !== null && !activeCategories.has(before.categoryId)) {
        return { categoryId: null, categorySource: CATEGORY_ORIGINS.none, ruleId: null };
    }
    return { categoryId: before.categoryId, categorySource: before.categorySource, ruleId: before.ruleId };
}

function categoryPatchChangesRow(row: Transaction, patch: TransactionPatch): boolean {
    if (patch.categorySource === undefined) {
        return false;
    }
    return row.categoryId !== patch.categoryId || row.categorySource !== patch.categorySource || row.ruleId !== patch.ruleId;
}

export function planRestore(
    row: Transaction,
    change: TransactionImportChange,
    activeCategories: ReadonlySet<string>,
    externalIdTaken: boolean
): RestorePlan {
    if (!contentMatches(row, change.afterState)) {
        return { kind: 'skip' };
    }
    const categoryPatch: TransactionPatch = categoryRestorePatch(row, change, activeCategories);
    const identityPatch: TransactionPatch = identityPatchOf(row, change.beforeState, externalIdTaken);
    const contentSame: boolean = contentMatches(row, change.beforeState);
    const identitySame: boolean = Object.keys(identityPatch).length === 0;
    const categoryUnchanged: boolean = !categoryPatchChangesRow(row, categoryPatch);
    if (contentSame && identitySame && categoryUnchanged) {
        return { kind: 'noop' };
    }
    return { kind: 'restore', patch: { ...contentPatchOf(change.beforeState), ...identityPatch, ...categoryPatch } };
}

export function planHandover(
    row: Transaction,
    nextOwner: TransactionImportChange,
    hasLaterUpdate: boolean,
    externalIdTaken: boolean
): HandoverPlan {
    const base: TransactionPatch = { importId: nextOwner.importId };
    if (nextOwner.kind === IMPORT_CHANGE_KINDS.updated || hasLaterUpdate) {
        return { patch: base, changedContent: false, skipped: false };
    }
    if (snapshotsEqual(nextOwner.beforeState, nextOwner.afterState)) {
        return { patch: base, changedContent: false, skipped: false };
    }
    if (!contentMatches(row, nextOwner.beforeState)) {
        return { patch: base, changedContent: false, skipped: true };
    }
    const identityPatch: TransactionPatch = identityPatchOf(row, nextOwner.afterState, externalIdTaken);
    return {
        patch: { ...base, ...contentPatchOf(nextOwner.afterState), ...identityPatch },
        changedContent: !contentMatches(row, nextOwner.afterState),
        skipped: false
    };
}
