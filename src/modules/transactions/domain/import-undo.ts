import { toCategoryOrigin, toDateString } from './transaction.mapper';
import {
    CATEGORY_ORIGINS,
    CategorizationOutcome,
    IMPORT_CHANGE_KINDS,
    IMPORT_STATUSES,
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
    { readonly kind: 'skip' } | { readonly kind: 'noop' } | { readonly kind: 'restore'; readonly patch: TransactionPatch };

export interface HandoverPlan {
    readonly patch: TransactionPatch;
    readonly changedContent: boolean;
    readonly skipped: boolean;
}

export interface OwnedHandover {
    readonly row: Transaction;
    readonly nextOwner: TransactionImportChange;
    readonly later: readonly TransactionImportChange[];
}

export interface OwnedSplit {
    readonly toDeleteIds: readonly string[];
    readonly toHandOver: readonly OwnedHandover[];
}

export function isInactiveImport(status: string): boolean {
    return status === IMPORT_STATUSES.undone || status === IMPORT_STATUSES.failed;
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

function categoryRestorePatch(row: Transaction, change: TransactionImportChange, activeCategories: ReadonlySet<string>): TransactionPatch {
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

export function groupChangesByTransaction(
    changes: readonly TransactionImportChange[],
    excludeImportId: string | null
): Map<string, TransactionImportChange[]> {
    const grouped: Map<string, TransactionImportChange[]> = new Map<string, TransactionImportChange[]>();
    for (const change of changes) {
        if (change.importId === excludeImportId) {
            continue;
        }
        const list: TransactionImportChange[] = grouped.get(change.transactionId) ?? [];
        list.push(change);
        grouped.set(change.transactionId, list);
    }
    return grouped;
}

export function splitOwnedRows(
    ownedRows: readonly Transaction[],
    followersByTx: ReadonlyMap<string, readonly TransactionImportChange[]>
): OwnedSplit {
    const toDeleteIds: string[] = [];
    const toHandOver: OwnedHandover[] = [];
    for (const row of ownedRows) {
        const [nextOwner, ...later]: readonly TransactionImportChange[] = followersByTx.get(row.id) ?? [];
        if (nextOwner === undefined) {
            toDeleteIds.push(row.id);
            continue;
        }
        toHandOver.push({ row, nextOwner, later });
    }
    return { toDeleteIds, toHandOver };
}

export function followersToRepoint(laterFollowers: readonly TransactionImportChange[]): TransactionImportChange[] {
    const targets: TransactionImportChange[] = [];
    for (const follower of laterFollowers) {
        targets.push(follower);
        if (follower.kind === IMPORT_CHANGE_KINDS.updated) {
            break;
        }
    }
    return targets;
}

function linkNextChanges(chain: readonly TransactionImportChange[], nextById: Map<string, TransactionImportChange>): void {
    for (const [index, entry] of chain.entries()) {
        const next: TransactionImportChange | undefined = chain[index + 1];
        if (next !== undefined) {
            nextById.set(entry.id, next);
        }
    }
}

export function nextChangeMapOf(chainByTx: ReadonlyMap<string, readonly TransactionImportChange[]>): Map<string, TransactionImportChange> {
    const nextById: Map<string, TransactionImportChange> = new Map<string, TransactionImportChange>();
    for (const chain of chainByTx.values()) {
        linkNextChanges(chain, nextById);
    }
    return nextById;
}

export function collectHandoverExternalIds(items: readonly OwnedHandover[]): string[] {
    const ids: string[] = [];
    for (const item of items) {
        if (item.nextOwner.afterState.externalId !== item.row.externalId) {
            ids.push(item.nextOwner.afterState.externalId);
        }
    }
    return ids;
}

export function collectRestoreExternalIds(changes: readonly TransactionImportChange[]): string[] {
    const ids: string[] = [];
    for (const change of changes) {
        if (change.beforeState.externalId !== change.afterState.externalId) {
            ids.push(change.beforeState.externalId);
        }
    }
    return ids;
}

export function externalIdOwnerMap(rows: readonly Transaction[]): Map<string, string> {
    return new Map<string, string>(rows.map((row: Transaction): [string, string] => [row.externalId, row.id]));
}

export function isExternalIdTaken(owners: ReadonlyMap<string, string>, externalId: string, rowId: string): boolean {
    const ownerId: string | undefined = owners.get(externalId);
    return ownerId !== undefined && ownerId !== rowId;
}

export function updateTakenOwners(takenOwners: Map<string, string>, row: Transaction, patch: TransactionPatch): void {
    if (patch.externalId === undefined || patch.externalId === row.externalId) {
        return;
    }
    takenOwners.delete(row.externalId);
    takenOwners.set(patch.externalId, row.id);
}
